import { firebaseConfig } from './firebase-config.mjs';
import { expenseForMember, loginEmail } from './accounts.mjs';

export async function connect() {
  const key = 'travel-expense-local-v1';
  if (!firebaseConfig) {
    return {
      watch(callback) {
        const read = () => callback(JSON.parse(localStorage.getItem(key) || '[]'));
        const listener = event => { if (event.key === key) read(); };
        read();
        window.addEventListener('storage', listener);
        return () => window.removeEventListener('storage', listener);
      },
      async change(id, update) {
        await navigator.locks.request(key, () => {
          const trips = JSON.parse(localStorage.getItem(key) || '[]');
          const revised = update(trips.find(trip => trip.id === id));
          localStorage.setItem(key, JSON.stringify([...trips.filter(trip => trip.id !== id), revised]));
        });
        return JSON.parse(localStorage.getItem(key));
      },
    };
  }

  const [appSdk, authSdk, dbSdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js'),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const db = dbSdk.getFirestore(app);
  const { collection, doc, getDoc, onSnapshot, query, runTransaction, setDoc, where } = dbSdk;
  const registry = collection(db, 'travelExpenseAccounts');
  const trips = collection(db, 'travelExpenseTrips');
  const accountDoc = username => doc(registry, loginEmail(username).split('@')[0]);
  const provisioningAuth = authSdk.getAuth(appSdk.initializeApp(firebaseConfig, 'provisioning'));
  await authSdk.setPersistence(provisioningAuth, authSdk.inMemoryPersistence);
  return {
    observeAccount: callback => authSdk.onAuthStateChanged(auth, callback),
    signIn: (username, password) => authSdk.signInWithEmailAndPassword(auth, loginEmail(username), password),
    signOut: () => authSdk.signOut(auth),
    async isAdmin(user) {
      const role = await getDoc(doc(db, 'travelExpenseRoles', 'admin'));
      return role.data()?.uid === user.uid;
    },
    async createAccount(username, password) {
      const ref = accountDoc(username);
      if ((await getDoc(ref)).exists()) throw new Error('This username already exists.');
      const credential = await authSdk.createUserWithEmailAndPassword(provisioningAuth, loginEmail(username), password);
      try {
        await setDoc(ref, { uid: credential.user.uid });
      } catch (error) {
        await authSdk.deleteUser(credential.user).catch(() => {});
        throw error;
      } finally {
        await authSdk.signOut(provisioningAuth);
      }
    },
    async findAccount(username) {
      const entry = await getDoc(accountDoc(username));
      if (!entry.exists()) throw new Error('No account matches this username.');
      return entry.data().uid;
    },
    watch(callback, onError, user, admin) {
      const source = admin ? trips : query(trips, where('memberUids', 'array-contains', user.uid));
      return onSnapshot(source, snapshot => {
        callback(snapshot.docs.map(item => item.data()));
      }, onError);
    },
    async change(id, update) {
      const ref = doc(trips, id);
      await runTransaction(db, async transaction => {
        const current = await transaction.get(ref);
        transaction.set(ref, update(current.data()));
      });
    },
    submitExpense(id, expense, user) {
      return this.change(id, trip => ({
        ...trip,
        expenses: [...trip.expenses, expenseForMember(trip, user.uid, expense)],
      }));
    },
  };
}
