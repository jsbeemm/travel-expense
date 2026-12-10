const { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } = require("node:crypto");
const { promisify } = require("node:util");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore } = require("firebase-admin/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");

initializeApp();
const db = getFirestore();
const derive = promisify(scrypt);
const pins = db.collection("travelExpensePins");
const registry = db.collection("travelExpenseAccounts");
const trips = db.collection("travelExpenseTrips");
const limit = 3;
const waitMs = 15 * 60 * 1000;

function normalizeName(input) {
  if (typeof input !== "string" || input.length > 120) {
    throw new HttpsError("invalid-argument", "Enter a traveler name.");
  }
  const name = input.normalize("NFKC").trim().replace(/\s+/gu, " ");
  if (!name || name.length > 60) throw new HttpsError("invalid-argument", "Enter a name of 1–60 characters.");
  return name;
}

function pinKey(name) {
  return createHash("sha256").update(name.toLowerCase()).digest("hex");
}

function validatePin(pin) {
  if (typeof pin !== "string" || !/^\d{1,8}$/.test(pin)) {
    throw new HttpsError("invalid-argument", "Enter a PIN of 1–8 digits.");
  }
}

async function buildPin(pin, uid) {
  validatePin(pin);
  const salt = randomBytes(24).toString("hex");
  const hash = await derive(pin, salt, 32);
  return { uid, salt, hash: hash.toString("hex"), attempts: 0, blockedUntil: 0 };
}

function buildSetup(uid) {
  const code = randomBytes(10).toString("hex").toUpperCase();
  const setupHash = createHash("sha256").update(code).digest("hex");
  return { code, record: { uid, setupHash, expiresAt: Date.now() + 48 * 60 * 60 * 1000 } };
}

function tripRef(tripId) {
  if (typeof tripId !== "string" || !/^[a-z0-9-]{1,36}$/i.test(tripId)) {
    throw new HttpsError("failed-precondition", "Open the Singapore trip first.");
  }
  return trips.doc(tripId);
}

function addTravelers(trip, accounts) {
  if (!trip) throw new HttpsError("not-found", "Singapore trip not found.");
  const members = { ...trip.members };
  const people = [...trip.people];
  const linked = new Set(Object.values(members));
  for (const account of accounts) {
    if (Object.hasOwn(members, account.uid)) continue;
    const name = account.name;
    let person = people.find(item => !linked.has(item.id) && pinKey(normalizeName(item.name)) === pinKey(name));
    if (!person) {
      person = { id: randomUUID(), name };
      people.push(person);
    }
    linked.add(person.id);
    members[account.uid] = person.id;
  }
  return { members, people, memberUids: Object.keys(members), personIds: people.map(person => person.id) };
}

async function syncTravelers(input) {
  const ref = tripRef(input.tripId);
  await db.runTransaction(async tx => {
    const trip = (await tx.get(ref)).data();
    const accounts = (await tx.get(registry)).docs.map(doc => ({ ...doc.data(), name: normalizeName(doc.data().name || doc.id) }));
    const roster = addTravelers(trip, accounts);
    if (roster.memberUids.length !== trip.memberUids.length) tx.update(ref, roster);
  });
}

async function requireAdmin(request) {
  if (request.auth?.token.firebase?.sign_in_provider !== "password") {
    throw new HttpsError("permission-denied", "Administrator access is required.");
  }
  const role = await db.doc("travelExpenseRoles/admin").get();
  if (role.data()?.uid !== request.auth.uid) {
    throw new HttpsError("permission-denied", "Administrator access is required.");
  }
}

async function createAccount(input, withSetup) {
  const name = normalizeName(input.name);
  const key = pinKey(name);
  const uid = "traveler-" + randomUUID();
  const setup = withSetup ? buildSetup(uid) : null;
  const credentials = setup ? setup.record : await buildPin(input.pin, uid);
  const trip = withSetup ? tripRef(input.tripId) : null;
  const account = registry.doc("pin-" + key);
  const pin = pins.doc(key);
  const legacyName = name.toLowerCase();
  await db.runTransaction(async tx => {
    const [existing, existingPin] = await tx.getAll(account, pin);
    const legacy = /^[a-z0-9][a-z0-9._-]{2,31}$/.test(legacyName) && (await tx.get(registry.doc(legacyName))).exists;
    if (existing.exists || existingPin.exists || legacy) throw new HttpsError("already-exists", "This traveler name already exists.");
    if (trip) tx.update(trip, addTravelers((await tx.get(trip)).data(), [{ uid, name }]));
    tx.create(account, { name, uid });
    tx.create(pin, credentials);
  });
  return setup ? { name, code: setup.code } : { name };
}

async function resetAccount(input, withSetup) {
  if (typeof input.accountId !== "string" || !/^[a-z0-9][a-z0-9._-]{2,67}$/.test(input.accountId)) {
    throw new HttpsError("invalid-argument", "Select a traveler account.");
  }
  const uid = "traveler-" + randomUUID();
  const setup = withSetup ? buildSetup(uid) : null;
  const credentials = setup ? setup.record : await buildPin(input.pin, uid);
  const account = registry.doc(input.accountId);
  return db.runTransaction(async tx => {
    const current = (await tx.get(account)).data();
    if (!current) throw new HttpsError("not-found", "Traveler account not found.");
    const name = normalizeName(current.name || account.id);
    const pin = pins.doc(pinKey(name));
    const previous = (await tx.get(pin)).data();
    if (previous && previous.uid !== current.uid) throw new HttpsError("already-exists", "This traveler name is already used by another account.");
    const assignedTrips = await tx.get(trips.where("memberUids", "array-contains", current.uid));
    for (const snapshot of assignedTrips.docs) {
      const members = { ...snapshot.data().members };
      members[uid] = members[current.uid];
      delete members[current.uid];
      tx.update(snapshot.ref, { members, memberUids: Object.keys(members) });
    }
    tx.update(account, { name, uid });
    tx.set(pin, credentials);
    return setup ? { name, code: setup.code } : { name };
  });
}

async function activate(input) {
  const name = normalizeName(input.name);
  validatePin(input.pin);
  const code = typeof input.code === "string" ? input.code.trim().toUpperCase() : "";
  if (!/^[A-F0-9]{20}$/.test(code)) throw new HttpsError("invalid-argument", "Enter the setup code from your admin.");
  const ref = pins.doc(pinKey(name));
  const invalid = () => new HttpsError("failed-precondition", "The setup code is invalid, expired, or already used.");
  const current = (await ref.get()).data();
  if (!current?.setupHash || current.expiresAt <= Date.now()) throw invalid();
  const hash = createHash("sha256").update(code).digest();
  if (!timingSafeEqual(hash, Buffer.from(current.setupHash, "hex"))) throw invalid();
  const credentials = await buildPin(input.pin, current.uid);
  await db.runTransaction(async tx => {
    const live = (await tx.get(ref)).data();
    if (live?.setupHash !== current.setupHash || live.uid !== current.uid || live.expiresAt <= Date.now()) throw invalid();
    tx.set(ref, credentials);
  });
  return { name };
}

async function signIn(input) {
  const name = normalizeName(input.name);
  validatePin(input.pin);
  const ref = pins.doc(pinKey(name));
  const current = (await ref.get()).data();
  const invalid = () => new HttpsError("unauthenticated", "Incorrect traveler name or PIN.");
  if (!current) throw invalid();
  if (!current.hash) throw new HttpsError("failed-precondition", "Use Set your PIN with the setup code from your admin.");
  if (current.blockedUntil > Date.now()) throw new HttpsError("resource-exhausted", "Too many attempts. Try again in 15 minutes.");
  const supplied = await derive(input.pin, current.salt, 32);
  const matches = timingSafeEqual(supplied, Buffer.from(current.hash, "hex"));
  const result = await db.runTransaction(async tx => {
    const live = (await tx.get(ref)).data();
    const now = Date.now();
    if (!live || live.uid !== current.uid) return "wrong";
    if (live.blockedUntil > now) return "blocked";
    if (matches) {
      if (live.attempts || live.blockedUntil) tx.update(ref, { attempts: 0, blockedUntil: 0 });
      return "ok";
    }
    const attempts = (live.blockedUntil ? 0 : live.attempts) + 1;
    tx.update(ref, { attempts, blockedUntil: attempts >= limit ? now + waitMs : 0 });
    return attempts >= limit ? "blocked" : "wrong";
  });
  if (result === "blocked") throw new HttpsError("resource-exhausted", "Too many attempts. Try again in 15 minutes.");
  if (result !== "ok") throw invalid();
  return { token: await getAuth().createCustomToken(current.uid, { travelExpenseTraveler: true }) };
}

exports.travelExpensePin = onCall({ region: "asia-southeast1", maxInstances: 2, timeoutSeconds: 30 }, async request => {
  const input = request.data || {};
  if (input.action === "signIn") return signIn(input);
  if (input.action === "activate") return activate(input);
  await requireAdmin(request);
  if (input.action === "create") return createAccount(input);
  if (input.action === "reset") return resetAccount(input);
  if (input.action === "createSetup") return createAccount(input, true);
  if (input.action === "resetSetup") return resetAccount(input, true);
  if (input.action === "syncTravelers") return syncTravelers(input);
  throw new HttpsError("invalid-argument", "Unknown account action.");
});
