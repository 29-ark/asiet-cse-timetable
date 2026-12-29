/* Accounts: sign-in, user records and admin actions on Firebase. No screens here; app.js draws them.
   What each person may read or change is enforced by firebase/firestore.rules, not by this file. */
(() => {
  const cfg = window.TT_FIREBASE;
  let auth = null, db = null;
  const LIBS = ['lib/firebase-app-compat.js', 'lib/firebase-auth-compat.js', 'lib/firebase-firestore-compat.js'];
  const load = src => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => no(new Error('Could not load ' + src)); document.head.appendChild(s); });
  const now = () => firebase.firestore.FieldValue.serverTimestamp();
  const ms = t => t && typeof t.toMillis === 'function' ? t.toMillis() : 0;
  const clean = (id, d) => ({ uid: id, name: d.name || '', email: d.email || '', role: d.role === 'admin' ? 'admin' : 'user', active: d.active === true, createdAt: ms(d.createdAt), lastSeen: ms(d.lastSeen) });
  const TEXT = {
    'auth/invalid-credential': 'That email and password do not match.', 'auth/wrong-password': 'That password is not right.', 'auth/user-not-found': 'That email and password do not match.',
    'auth/invalid-login-credentials': 'That email and password do not match.', 'auth/invalid-email': 'That email address is not complete.',
    'auth/too-many-requests': 'Too many tries. Wait a few minutes, then try again.', 'auth/network-request-failed': 'No internet connection. Check it and try again.',
    'auth/user-disabled': 'This account has been turned off. Ask your admin.', 'auth/weak-password': 'Use a longer password, at least 8 characters.',
    'auth/email-already-in-use': 'A login with this email already exists. If it is not in the list, delete it in the Firebase console first.', 'auth/operation-not-allowed': 'Email sign-in is not turned on in Firebase yet.',
    'auth/popup-blocked': 'Your browser blocked the Google window. Allow pop-ups for this site, then try again.', 'auth/popup-closed-by-user': 'The Google window was closed before you signed in.', 'auth/cancelled-popup-request': 'The Google window was closed before you signed in.',
    'auth/unauthorized-domain': 'Google sign-in is not allowed on this address yet. Add it in Firebase under Authentication, Settings, Authorized domains.',
    'permission-denied': 'Your account is not allowed to do that.', 'unavailable': 'Could not reach the server. Check your internet and try again.'
  };
  const A = window.TTAccounts = {
    enabled: !!cfg, me: null,
    text: e => TEXT[e && e.code] || (e && e.message) || 'Something went wrong. Try again.',
    async init(onUser) {
      for (const l of LIBS) await load(l);
      firebase.initializeApp(cfg); auth = firebase.auth(); db = firebase.firestore();
      A.db = db; auth.onAuthStateChanged(u => onUser(u));
    },
    async signIn(email, password, keep) {
      const P = firebase.auth.Auth.Persistence;
      await auth.setPersistence(keep ? P.LOCAL : P.SESSION);
      await auth.signInWithEmailAndPassword(email.trim(), password);
    },
    async google(keep) {
      const P = firebase.auth.Auth.Persistence, g = new firebase.auth.GoogleAuthProvider(); g.setCustomParameters({ prompt: 'select_account' });
      await auth.setPersistence(keep ? P.LOCAL : P.SESSION);
      await auth.signInWithPopup(g);
    },
    hasPassword: () => !!(auth.currentUser && auth.currentUser.providerData.some(p => p.providerId === 'password')),
    signOut: () => auth.signOut(),
    reset: email => auth.sendPasswordResetEmail(email.trim()),
    // the record that says who this person is; without an active one the rules refuse everything
    async loadMe(u) {
      const ref = db.doc('profiles/' + u.uid); let sn = await ref.get();
      if (!sn.exists) {
        // only the owner named in the rules can create their own record
        try { await ref.set({ name: (u.displayName || (u.email || 'Admin').split('@')[0]).slice(0, 80), email: u.email || '', role: 'admin', active: true, createdAt: now(), lastSeen: null }); sn = await ref.get(); }
        catch (e) { if (e && e.code === 'permission-denied') return null; throw e; }
      }
      A.me = clean(u.uid, sn.data());
      if (A.me.active) ref.update({ lastSeen: now() }).catch(e => console.warn('last seen not saved', e.code));
      return A.me;
    },
    async list() { const q = await db.collection('profiles').get(); return q.docs.map(d => clean(d.id, d.data({ serverTimestamps: 'estimate' }))).sort((a, b) => a.name.localeCompare(b.name)); },
    // a second Firebase app makes the login, so the admin stays signed in
    async create({ name, email, password, role }) {
      const app = firebase.apps.find(a => a.name === 'creator') || firebase.initializeApp(cfg, 'creator'); const au = app.auth();
      await au.setPersistence(firebase.auth.Auth.Persistence.NONE);
      const { user } = await au.createUserWithEmailAndPassword(email.trim(), password);
      try { await db.doc('profiles/' + user.uid).set({ name: name.trim(), email: user.email, role, active: true, createdAt: now(), lastSeen: null }); }
      catch (e) { await user.delete().catch(() => { }); throw e; }
      finally { await au.signOut().catch(() => { }); }
    },
    // full staff names, { code: name }: readable only by people who are signed in
    async names() { const sn = await db.doc('shared/staff').get(); return sn.exists ? sn.data().names || {} : {}; },
    saveNames: names => db.doc('shared/staff').set({ names }),
    update: (uid, patch) => db.doc('profiles/' + uid).update(patch),
    async changePassword(cur, next) {
      const u = auth.currentUser;
      await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email, cur));
      await u.updatePassword(next);
    }
  };
})();
