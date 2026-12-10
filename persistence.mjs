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

  const [appSdk, authSdk, dbSdk, functionsSdk] = await Promise.all([
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js'),
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js'),
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js'),
    import('https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js'),
  ]);
  const app = appSdk.initializeApp(firebaseConfig);
  const auth = authSdk.getAuth(app);
  const db = dbSdk.getFirestore(app);
  const { collection, doc, getDoc, onSnapshot, query, runTransaction, where } = dbSdk;
  const registry = collection(db, 'travelExpenseAccounts');
  const trips = collection(db, 'travelExpenseTrips');
  const callPin = functionsSdk.httpsCallable(functionsSdk.getFunctions(app, 'asia-southeast1'), 'travelExpensePin');
  return {
    observeAccount: callback => authSdk.onAuthStateChanged(auth, callback),
    signIn: (username, password) => authSdk.signInWithEmailAndPassword(auth, loginEmail(username), password),
    async signInTraveler(name, pin) {
      const { data } = await callPin({ action: 'signIn', name, pin });
      await authSdk.signInWithCustomToken(auth, data.token);
    },
    signOut: () => authSdk.signOut(auth),
    async sessionRole(user) {
      const token = await user.getIdTokenResult();
      if (token.signInProvider === 'custom' && token.claims.travelExpenseTraveler === true) return 'traveler';
      if (token.signInProvider !== 'password') return null;
      const role = await getDoc(doc(db, 'travelExpenseRoles', 'admin'));
      return role.data()?.uid === user.uid ? 'admin' : 'traveler';
    },
    async createAccount(name, pin) {
      return (await callPin({ action: 'create', name, pin })).data;
    },
    async resetAccount(accountId, pin) {
      return (await callPin({ action: 'reset', accountId, pin })).data;
    },
    watchAccounts(callback, onError) {
      return onSnapshot(registry, snapshot => {
        callback(snapshot.docs.map(entry => ({ id: entry.id, name: entry.data().name || entry.id, uid: entry.data().uid })));
      }, onError);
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
    linkAccount(tripId, accountId, update) {
      const ref = doc(trips, tripId);
      return runTransaction(db, async transaction => {
        const account = await transaction.get(doc(registry, accountId));
        const trip = await transaction.get(ref);
        if (!account.exists()) throw new Error('Traveler account not found.');
        transaction.set(ref, update(trip.data(), account.data().uid));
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
