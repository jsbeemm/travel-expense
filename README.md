# Trip expenses

The admin manages the Singapore trip, adds travelers, and links their accounts. In **Settings**, create a traveler account with a name and a PIN of 1–8 digits, or select an existing account to reset its PIN. **Copy sign-in details** copies the common app link, traveler name, and PIN for private sharing. Travelers sign in to see their share and settlements and can record an expense they paid. The admin records repayments and can remove incorrect entries.

Expenses are split equally among the selected travelers in whole MMK. Any remainder is allocated one kyat at a time in traveler order. Recording a partial repayment recalculates the outstanding balances.

## Set up the admin

1. In Firebase Authentication, enable the **Email/Password** sign-in provider.
2. In **Authentication → Users**, create an account with the email `yourusername@login.travel-expense.invalid` and a password you choose. Use a lowercase username of 3–32 letters, digits, periods, underscores, or hyphens, starting with a letter or digit. Copy the account's UID.
3. In the default Firestore database, create a document at `travelExpenseRoles/admin`. Add a string field named `uid` whose value is the copied UID.
4. Deploy the `travelExpensePin` callable from the `travel-expense` functions codebase. Its runtime service account needs Firestore access and permission to sign Firebase custom tokens. The browser does not have direct access to the PIN records.
5. Deploy the Firestore rules. If the Firebase project serves another app, merge the new paths into the existing rules before deploying. For a dedicated project, run `firebase deploy --only firestore:rules --project js-bee`.
6. Open **Admin sign in** and use the username portion and the chosen password. Use **Settings → Create traveler account**, then select the account under **Travelers** and click **Add traveler**.

The admin's email-shaped login identifier is internal to Firebase. Travelers use their name and PIN on the shared app URL. PIN reset keeps existing trip records and invalidates the traveler's previous trip access. Reset PIN also converts any earlier traveler account that used a username and password.

Trip members can read the underlying ledger for the trips they join. The member dashboard highlights their own expenses, share, and settlements. Firestore rules limit members to appending expenses with themselves as payer. Admin access is assigned by UID in the Firebase Console.

Trips previously entered with Google sign-in live in the legacy `users/{uid}/trips` collection. The new shared dashboard uses `travelExpenseTrips`.

## Run locally or publish

Run `npx --yes http-server . -p 8080 -c-1` and open [localhost:8080](http://localhost:8080). The committed Firebase config connects to `js-bee`. Setting the config to `null` enables browser-only demo mode.

For GitHub Pages, set **Settings → Pages → Deploy from a branch** to **main** and **/(root)**.
