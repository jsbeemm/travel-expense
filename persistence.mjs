import { firebaseConfig } from './firebase-config.mjs';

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
  const { collection, doc, onSnapshot, runTransaction } = dbSdk;
  return {
    observeAccount: callback => authSdk.onAuthStateChanged(auth, callback),
    signIn: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
    signOut: () => authSdk.signOut(auth),
    watch(callback, onError, user) {
      return onSnapshot(collection(db, 'users', user.uid, 'trips'), snapshot => {
        callback(snapshot.docs.map(item => item.data()));
      }, onError);
    },
    async change(id, update, user) {
      const ref = doc(db, 'users', user.uid, 'trips', id);
      await runTransaction(db, async transaction => {
        const current = await transaction.get(ref);
        transaction.set(ref, update(current.data()));
      });
    },
  };
}
