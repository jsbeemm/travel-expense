import { summarize } from './ledger.mjs';
import { connect } from './persistence.mjs';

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
  $('account-tools').hidden = !admin || !storage?.signIn;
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
  const assignments = Object.entries(trip.members || {});
  const linkedPeople = new Set(assignments.map(([, personId]) => personId));
  const available = accounts.filter(item => !Object.hasOwn(trip.members || {}, item.uid));
  const unlinkedPeople = people.filter(person => !linkedPeople.has(person.id));
  $('assign-account').hidden = !admin || !available.length;
  $('account-picker-help').hidden = !admin || !!available.length;
  $('account-picker-help').textContent = accounts.length
    ? 'All traveler accounts are linked to this trip.'
    : 'Create a traveler account in Settings to add it here.';
  const picker = $('assign-account');
  updateOptions(picker.elements.username, 'Select an account', available.map(item => [item.name, item.id]));
  $('existing-person').hidden = !unlinkedPeople.length;
  updateOptions(picker.elements.person, 'Add as a new traveler', unlinkedPeople.map(person => [person.name, person.id]));
  $('total').textContent = money(total);
  $('summary-label').textContent = admin ? 'Travelers' : 'Your share';
  $('count').textContent = admin ? String(people.length) : money(visiblePeople[0]?.share || 0);
  $('paid').textContent = money(visiblePayments.reduce((sum, payment) => sum + (admin || payment.from === memberId ? payment.amount : 0), 0));
  $('remaining').textContent = money(visibleDue.reduce((sum, payment) => sum + (admin || payment.from === memberId ? payment.amount : 0), 0));
  showRows('people', visiblePeople.map(person => {
    const item = row(
    person.name,
    'Paid upfront: ' + money(person.paid) + ' · ' + (
      person.balance > 0 ? 'To receive: ' + money(person.balance)
        : person.balance < 0 ? 'To pay: ' + money(-person.balance) : 'Settled'
    ),
    'Share: ' + money(person.share),
    );
    const linked = admin && assignments.find(([, personId]) => personId === person.id);
    if (linked) {
      const button = element('button', 'Unlink account', 'light');
      button.type = 'button';
      button.onclick = () => unlinkAccount(trip.id, person.id, button);
      item.append(button);
    }
    return item;
  }), 'No travelers yet.');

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

function clearAccountDetails() {
  $('account-details').value = '';
  $('account-share').hidden = true;
}

function showAccountDetails(name, pin) {
  const link = new URL(location.pathname, location.origin);
  $('account-details').value = `App: ${link.href}\nTraveler: ${name}\nPIN: ${pin}`;
  $('account-share').hidden = false;
}

bindForm('create-account', (data, form, button) => act(async () => {
  clearAccountDetails();
  const pin = data.get('pin');
  const { name } = await storage.createAccount(data.get('name'), pin);
  showAccountDetails(name, pin);
  form.reset();
  notice('Account created. Select it under Travelers to add it to the trip.');
}, button));

bindForm('reset-account', (data, form, button) => act(async () => {
  clearAccountDetails();
  const pin = data.get('pin');
  const { name } = await storage.resetAccount(data.get('account'), pin);
  showAccountDetails(name, pin);
  form.reset();
  notice('PIN reset. Share the new sign-in details with the traveler.');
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

bindForm('assign-account', (data, form, button) => {
  const account = accounts.find(item => item.id === data.get('username'));
  if (!account) return notice('Select a traveler account.');
  const existing = data.get('person');
  const newPerson = { id: uuid(), name: account.name };
  const tripId = trip.id;
  act(async () => {
    await storage.linkAccount(tripId, account.id, (trip, uid) => {
      const members = { ...trip.members };
      if (Object.hasOwn(members, uid)) throw new Error('This account is already linked.');
      if (existing && (!trip.people.some(person => person.id === existing) || Object.values(members).includes(existing))) {
        throw new Error('This traveler is no longer available to link.');
      }
      const people = existing ? trip.people : [...trip.people, newPerson];
      members[uid] = existing || newPerson.id;
      return { ...trip, people, personIds: people.map(person => person.id), members, memberUids: Object.keys(members) };
    });
    form.reset();
  }, button);
});

function unlinkAccount(tripId, personId, button) {
  if (!confirm('Remove this traveler’s access to the trip?')) return;
  save(tripId, trip => {
    const members = Object.fromEntries(Object.entries(trip.members).filter(([, person]) => person !== personId));
    return { ...trip, members, memberUids: Object.keys(members) };
  }, null, button);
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
  account = user;
  admin = false;
  $('auth').hidden = !user;
  $('login').hidden = !!user;
  $('workspace').hidden = true;
  receive([]);
  if (!user) return;
  try {
    const role = await storage.sessionRole(user);
    if (account !== user) return;
    if (!role) {
      await storage.signOut();
      return;
    }
    admin = role === 'admin';
    $('workspace').hidden = false;
    render();
    unsubscribe = watchSingapore(user);
    if (admin) {
      unsubscribeAccounts = storage.watchAccounts(items => {
        if (account !== user) return;
        accounts = items.sort((a, b) => a.name.localeCompare(b.name));
        render();
      }, error => notice(error.message));
    }
  } catch (error) {
    if (account === user) notice(error.message);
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
    $('workspace').hidden = false;
    watchSingapore(undefined);
  }
} catch (error) {
  notice('Could not open the app. ' + error.message);
}
