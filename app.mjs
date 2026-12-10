import { summarize } from './ledger.mjs';
import { connect } from './persistence.mjs?v=20261210-setup2';

const $ = id => document.getElementById(id);
const money = amount => new Intl.NumberFormat('en').format(amount) + ' MMK';
const uuid = () => crypto.randomUUID();
const singaporeId = 'singapore';
const singaporeNames = new Set(['singapore', 'singapore trip', 'singapore trip expense']);
let trip;
let account;
let admin = false;
let unsubscribe;
let unsubscribeAccounts;
let accounts = [];
let syncingRoster = false;
let lastRosterRequest = '';
let busy = false;
let storage;

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function notice(message = '') {
  const target = document.querySelector('dialog[open] .feedback') || $('notice');
  for (const panel of document.querySelectorAll('#notice, .feedback')) {
    panel.textContent = panel === target ? message : '';
    panel.hidden = panel !== target || !message;
  }
}

function receive(items) {
  trip = items.find(item => item.id === singaporeId)
    || items.find(item => singaporeNames.has(item.title.trim().toLowerCase()));
  render();
  reconcileRoster();
}

async function reconcileRoster() {
  if (!admin || !trip || !storage.syncTravelers || syncingRoster) return;
  const missing = accounts.filter(item => !Object.hasOwn(trip.members || {}, item.uid));
  if (!missing.length) return;
  const signature = JSON.stringify([trip.id, ...missing.map(item => item.uid)]);
  if (signature === lastRosterRequest) return;
  lastRosterRequest = signature;
  syncingRoster = true;
  try {
    await storage.syncTravelers(trip.id);
  } catch (error) {
    notice('Could not update the traveler list. ' + error.message);
  } finally {
    syncingRoster = false;
    reconcileRoster();
  }
}

function showRows(id, rows, empty) {
  $(id).replaceChildren(...(rows.length ? rows : [element('p', empty, 'empty')]));
}

function row(title, detail, amount) {
  const result = element('div', '', 'row');
  const description = element('div');
  description.append(element('strong', title), element('small', detail));
  result.append(description, element('strong', amount));
  return result;
}

function withRemove(item, tripId, field, id, label) {
  if (!admin) return item;
  const button = element('button', 'Remove', 'light');
  button.type = 'button';
  button.setAttribute('aria-label', 'Remove ' + label);
  button.onclick = () => {
    if (!confirm('Remove ' + label + ' from this trip?')) return;
    save(tripId, trip => ({ ...trip, [field]: trip[field].filter(entry => entry.id !== id) }), null, button);
  };
  item.append(button);
  return item;
}

function render() {
  $('open-settings').hidden = !account || $('workspace').hidden;
  $('account-tools').hidden = !admin || !storage?.signIn || !trip;
  const reset = $('reset-account');
  reset.hidden = !accounts.length;
  updateOptions(reset.elements.account, 'Select an account', accounts.map(item => [item.name, item.id]));
  $('details').hidden = !trip;
  $('no-trip').hidden = !!trip || admin;
  if (!trip) return;

  const { total, people, due } = summarize(trip);
  const memberId = trip.members?.[account?.uid];
  const visiblePeople = admin ? people : people.filter(person => person.id === memberId);
  const visibleDue = admin ? due : due.filter(payment => payment.from === memberId || payment.to === memberId);
  const visiblePayments = admin ? trip.payments : trip.payments.filter(payment => payment.from === memberId || payment.to === memberId);
  const visibleExpenses = admin ? trip.expenses : trip.expenses.filter(expense => expense.payer === memberId || expense.for.includes(memberId));
  const names = new Map(trip.people.map(person => [person.id, person.name]));
  $('payer-field').hidden = !admin;
  $('new-expense').elements.payer.disabled = !admin;
  $('total').textContent = money(total);
  $('summary-label').textContent = admin ? 'Travelers' : 'Your share';
  $('count').textContent = admin ? String(people.length) : money(visiblePeople[0]?.share || 0);
  $('paid').textContent = money(visiblePayments.reduce((sum, payment) => sum + (admin || payment.from === memberId ? payment.amount : 0), 0));
  $('remaining').textContent = money(visibleDue.reduce((sum, payment) => sum + (admin || payment.from === memberId ? payment.amount : 0), 0));
  showRows('people', visiblePeople.map(person => row(
    person.name,
    'Paid upfront: ' + money(person.paid) + ' · ' + (
      person.balance > 0 ? 'To receive: ' + money(person.balance)
        : person.balance < 0 ? 'To pay: ' + money(-person.balance) : 'Settled'
    ),
    'Share: ' + money(person.share),
  )), 'No travelers yet.');

  const expenseForm = $('new-expense');
  expenseForm.hidden = !people.length;
  $('expense-help').hidden = !!people.length;
  if ($('beneficiaries').dataset.people !== people.map(person => person.id).join(',')) {
    const payer = expenseForm.elements.payer;
    const previous = payer.value;
    payer.replaceChildren(...people.map(person => new Option(person.name, person.id)));
    if (names.has(previous)) payer.value = previous;
    $('beneficiaries').replaceChildren(...people.map(person => {
      const label = element('label');
      const checkbox = element('input');
      Object.assign(checkbox, { type: 'checkbox', name: 'beneficiary', value: person.id, checked: true });
      label.append(checkbox, person.name);
      return label;
    }));
    $('beneficiaries').dataset.people = people.map(person => person.id).join(',');
  }

  showRows('expenses', [...visibleExpenses].reverse().map(expense => withRemove(row(
    expense.title,
    'Paid by ' + names.get(expense.payer) + ' · Split among ' + expense.for.map(id => names.get(id)).join(', '),
    money(expense.amount),
  ), trip.id, 'expenses', expense.id, expense.title)), 'No expenses yet.');
  const route = payment => names.get(payment.from) + ' → ' + names.get(payment.to);
  showRows('due', visibleDue.map(payment => {
    const item = row(route(payment), 'Left to pay', money(payment.amount));
    if (!admin) return item;
    const form = element('form');
    const amount = element('input');
    Object.assign(amount, { type: 'number', min: '1', max: String(payment.amount), value: String(payment.amount), required: true });
    amount.setAttribute('aria-label', route(payment) + ' payment amount (MMK)');
    form.append(amount, element('button', 'Record payment'));
    form.onsubmit = event => {
      event.preventDefault();
      const value = amount.valueAsNumber;
      const id = uuid();
      save(trip.id, current => {
        const outstanding = summarize(current).due.find(item => item.from === payment.from && item.to === payment.to);
        if (!Number.isSafeInteger(value) || value < 1 || value > (outstanding?.amount || 0)) {
          throw new Error('The outstanding balance has changed. Check the amount and try again.');
        }
        return { ...current, payments: [...current.payments, { from: payment.from, to: payment.to, amount: value, id }] };
      }, null, event.submitter);
    };
    item.append(form);
    return item;
  }), 'No outstanding payments.');
  showRows('payments', [...visiblePayments].reverse().map(payment => withRemove(row(
    route(payment), 'Paid', money(payment.amount),
  ), trip.id, 'payments', payment.id, 'payment for ' + route(payment))), 'No payments recorded yet.');
}

async function act(operation, button) {
  if (busy) return;
  busy = true;
  if (button) button.disabled = true;
  notice();
  try {
    await operation();
  } catch (error) {
    notice('Could not complete the request. ' + error.message);
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
}

function save(id, update, form, button) {
  return act(async () => {
    const items = await storage.change(id, update);
    form?.reset();
    if (items) receive(items);
  }, button);
}

function bindForm(id, handler) {
  const form = $(id);
  form.onsubmit = event => {
    event.preventDefault();
    handler(new FormData(form), form, event.submitter);
  };
}

bindForm('new-expense', (data, form, button) => {
  const title = data.get('title').trim();
  const amount = Number(data.get('amount'));
  const beneficiaries = data.getAll('beneficiary');
  const payer = data.get('payer');
  if (!title || !beneficiaries.length) return notice('Enter an expense name and select at least one traveler.');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999) return notice('Enter a valid whole amount.');
  const expense = { id: uuid(), title, amount, payer, for: beneficiaries };
  if (admin) {
    save(trip.id, trip => ({ ...trip, expenses: [...trip.expenses, expense] }), form, button);
  } else {
    const tripId = trip.id;
    act(async () => {
      await storage.submitExpense(tripId, expense, account);
      form.reset();
    }, button);
  }
});

bindForm('sign-in', (data, form, button) => act(async () => {
  await storage.signIn(data.get('username'), data.get('password'));
  form.reset();
}, button));

bindForm('traveler-sign-in', (data, form, button) => act(async () => {
  await storage.signInTraveler(data.get('name'), data.get('pin'));
  form.reset();
}, button));

bindForm('activate-account', (data, form, button) => act(async () => {
  const { name } = await storage.activateAccount(data.get('name'), data.get('code'), data.get('pin'));
  form.reset();
  $('pin-setup').open = false;
  const login = $('traveler-sign-in');
  login.elements.name.value = name;
  login.elements.pin.focus();
  notice('PIN saved. Sign in with the PIN you just set.');
}, button));

function clearAccountDetails() {
  $('account-details').value = '';
  $('account-share').hidden = true;
}

function showAccountDetails(name, code) {
  const link = new URL(location.pathname, location.origin);
  $('account-details').value = `App: ${link.href}\nTraveler: ${name}\nSetup code: ${code}\nChoose Set your PIN. The code expires in 48 hours.`;
  $('account-share').hidden = false;
}

bindForm('create-account', (data, form, button) => act(async () => {
  clearAccountDetails();
  const { name, code } = await storage.createAccount(data.get('name'), trip.id);
  showAccountDetails(name, code);
  form.reset();
  notice('Traveler added to the trip. Share the setup code so they can choose their PIN.');
}, button));

bindForm('reset-account', (data, form, button) => act(async () => {
  clearAccountDetails();
  const { name, code } = await storage.resetAccount(data.get('account'));
  showAccountDetails(name, code);
  form.reset();
  notice('PIN reset. Share the new setup code so the traveler can choose another PIN.');
}, button));

$('copy-account').onclick = async () => {
  const details = $('account-details');
  try {
    await navigator.clipboard.writeText(details.value);
    notice('Sign-in details copied.');
  } catch {
    details.focus();
    details.select();
    notice('Press Ctrl+C to copy the selected sign-in details.');
  }
};

function updateOptions(select, placeholder, options) {
  const previous = select.value;
  select.replaceChildren(new Option(placeholder, ''), ...options.map(([label, value]) => new Option(label, value)));
  if (options.some(([, value]) => value === previous)) select.value = previous;
}

$('open-settings').onclick = () => {
  notice();
  $('settings-dialog').showModal();
};
for (const button of document.querySelectorAll('[data-close]')) {
  button.onclick = () => button.closest('dialog').close();
}
for (const dialog of document.querySelectorAll('dialog')) {
  dialog.addEventListener('close', () => {
    for (const form of dialog.querySelectorAll('form')) form.reset();
    if (dialog.id === 'settings-dialog') clearAccountDetails();
    notice();
  });
}

async function watch(user) {
  unsubscribe?.();
  unsubscribeAccounts?.();
  accounts = [];
  lastRosterRequest = '';
  account = user;
  admin = false;
  $('auth').hidden = !user;
  $('login').hidden = !!user;
  $('workspace').hidden = true;
  receive([]);
  if (!user) {
    $('startup').hidden = true;
    return;
  }
  try {
    const role = await storage.sessionRole(user);
    if (account !== user) return;
    if (!role) {
      await storage.signOut();
      return;
    }
    admin = role === 'admin';
    $('startup').hidden = true;
    $('workspace').hidden = false;
    render();
    unsubscribe = watchSingapore(user);
    if (admin) {
      unsubscribeAccounts = storage.watchAccounts(items => {
        if (account !== user) return;
        accounts = items.sort((a, b) => a.name.localeCompare(b.name));
        render();
        reconcileRoster();
      }, error => notice(error.message));
    }
  } catch (error) {
    if (account === user) {
      $('startup').hidden = true;
      notice(error.message);
    }
  }
}

function watchSingapore(user) {
  let initialized = false;
  return storage.watch(async items => {
    if (account !== user) return;
    receive(items);
    if (trip || !admin || initialized) return;
    initialized = true;
    try {
      const result = await storage.change(singaporeId, current => current || {
        id: singaporeId, title: 'Singapore trip expense', created: Date.now(),
        people: [], personIds: [], members: {}, memberUids: [], expenses: [], payments: [],
      });
      if (result && account === user) receive(result);
    } catch (error) {
      if (account === user) notice('Could not open the Singapore trip. ' + error.message);
    }
  }, error => notice(error.message), user, admin);
}

try {
  storage = await connect();
  $('auth').hidden = true;
  if (storage.signIn) {
    storage.observeAccount(watch);
    $('auth').onclick = async () => {
      $('auth').disabled = true;
      notice();
      try {
        if (account) {
          await storage.signOut();
          $('settings-dialog').close();
        }
      } catch (error) {
        notice(error.message);
      } finally {
        $('auth').disabled = false;
      }
    };
  } else {
    admin = true;
    $('startup').hidden = true;
    $('workspace').hidden = false;
    watchSingapore(undefined);
  }
} catch (error) {
  $('startup').hidden = true;
  notice('Could not open the app. ' + error.message);
}
