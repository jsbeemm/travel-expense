import { summarize } from './ledger.mjs';
import { connect } from './persistence.mjs';

const $ = id => document.getElementById(id);
const money = amount => new Intl.NumberFormat('en').format(amount) + ' MMK';
const uuid = () => crypto.randomUUID();
let trips = [];
let selected = '';
let newlyCreated = '';
let account;
let admin = false;
let unsubscribe;
let busy = false;
let storage;

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function notice(message = '') {
  $('notice').textContent = message;
  $('notice').hidden = !message;
}

function receive(items) {
  trips = items.sort((a, b) => b.created - a.created || a.id.localeCompare(b.id));
  if (newlyCreated && trips.some(trip => trip.id === newlyCreated)) {
    selected = newlyCreated;
    newlyCreated = '';
  }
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
  const trip = trips.find(item => item.id === selected) || trips[0];
  selected = trip?.id || '';
  $('trip').replaceChildren(...(trips.length
    ? trips.map(item => new Option(item.title, item.id))
    : [new Option('No trips yet', '')]));
  $('trip').value = selected;
  $('details').hidden = !trip;
  $('new-trip').hidden = !admin;
  $('account-tools').hidden = !admin || !storage?.signIn;
  if (!trip) return;

  const { total, people, due } = summarize(trip);
  const memberId = trip.members?.[account?.uid];
  const visiblePeople = admin ? people : people.filter(person => person.id === memberId);
  const visibleDue = admin ? due : due.filter(payment => payment.from === memberId || payment.to === memberId);
  const visiblePayments = admin ? trip.payments : trip.payments.filter(payment => payment.from === memberId || payment.to === memberId);
  const visibleExpenses = admin ? trip.expenses : trip.expenses.filter(expense => expense.payer === memberId || expense.for.includes(memberId));
  const names = new Map(trip.people.map(person => [person.id, person.name]));
  $('new-person').hidden = !admin;
  $('payer-field').hidden = !admin;
  $('new-expense').elements.payer.disabled = !admin;
  $('assign-account').hidden = !admin || !storage?.signIn || !people.length;
  const personSelect = $('assign-account').elements.person;
  const selectedPerson = personSelect.value;
  personSelect.replaceChildren(...people.map(person => new Option(person.name, person.id)));
  if (names.has(selectedPerson)) personSelect.value = selectedPerson;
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
    if (form?.id === 'new-trip') newlyCreated = id;
    form?.reset();
    receive(items || trips);
  }, button);
}

function bindForm(id, handler) {
  const form = $(id);
  form.onsubmit = event => {
    event.preventDefault();
    handler(new FormData(form), form, event.submitter);
  };
}

bindForm('new-trip', (data, form, button) => {
  const title = data.get('title').trim();
  if (!title) return notice('Enter a trip name.');
  const id = uuid();
  const trip = { id, title, created: Date.now(), people: [], personIds: [], members: {}, memberUids: [], expenses: [], payments: [] };
  save(id, () => trip, form, button);
});

bindForm('new-person', (data, form, button) => {
  const name = data.get('person').trim();
  if (!name) return notice('Enter a traveler name.');
  const person = { id: uuid(), name };
  save(selected, trip => {
    if (trip.people.some(item => item.name === name)) throw new Error('This traveler name already exists.');
    return { ...trip, people: [...trip.people, person], personIds: [...trip.people.map(item => item.id), person.id] };
  }, form, button);
});

bindForm('new-expense', (data, form, button) => {
  const title = data.get('title').trim();
  const amount = Number(data.get('amount'));
  const beneficiaries = data.getAll('beneficiary');
  const payer = data.get('payer');
  if (!title || !beneficiaries.length) return notice('Enter an expense name and select at least one traveler.');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999) return notice('Enter a valid whole amount.');
  const expense = { id: uuid(), title, amount, payer, for: beneficiaries };
  if (admin) {
    save(selected, trip => ({ ...trip, expenses: [...trip.expenses, expense] }), form, button);
  } else {
    act(async () => {
      await storage.submitExpense(selected, expense, account);
      form.reset();
    }, button);
  }
});

bindForm('sign-in', (data, form, button) => act(async () => {
  await storage.signIn(data.get('username'), data.get('password'));
  form.reset();
}, button));

bindForm('create-account', (data, form, button) => act(async () => {
  await storage.createAccount(data.get('username'), data.get('password'));
  form.reset();
  notice('Account created. Link its username to a traveler on a trip.');
}, button));

bindForm('assign-account', (data, form, button) => {
  const tripId = selected;
  act(async () => {
    const uid = await storage.findAccount(data.get('username'));
    const personId = data.get('person');
    await storage.change(tripId, trip => {
      const members = Object.fromEntries(Object.entries(trip.members).filter(([key, person]) => key !== uid && person !== personId));
      members[uid] = personId;
      return { ...trip, members, memberUids: Object.keys(members) };
    });
    form.reset();
    notice('Account linked to this trip.');
  }, button);
});

$('unlink-account').onclick = event => {
  const personId = $('assign-account').elements.person.value;
  if (!confirm('Remove this traveler’s access to the trip?')) return;
  save(selected, trip => {
    const members = Object.fromEntries(Object.entries(trip.members).filter(([, person]) => person !== personId));
    return { ...trip, members, memberUids: Object.keys(members) };
  }, null, event.currentTarget);
};

$('trip').onchange = () => {
  selected = $('trip').value;
  $('new-expense').reset();
  $('new-person').reset();
  notice();
  render();
};

async function watch(user) {
  unsubscribe?.();
  account = user;
  admin = false;
  selected = '';
  newlyCreated = '';
  receive([]);
  $('auth').textContent = 'Sign out';
  $('auth').hidden = !user;
  $('login').hidden = !!user;
  $('workspace').hidden = true;
  if (!user) return;
  if (!user.providerData.some(provider => provider.providerId === 'password')) {
    await storage.signOut();
    return;
  }
  try {
    const role = await storage.isAdmin(user);
    if (account !== user) return;
    admin = role;
    $('workspace').hidden = false;
    unsubscribe = storage.watch(receive, error => notice(error.message), user, admin);
  } catch (error) {
    if (account === user) notice(error.message);
  }
}

try {
  storage = await connect();
  $('auth').hidden = true;
  $('storage').textContent = storage.signIn ? '' : 'Demo data is saved in this browser.';
  if (storage.signIn) {
    storage.observeAccount(watch);
    $('auth').onclick = async () => {
      $('auth').disabled = true;
      notice();
      try {
        if (account) await storage.signOut();
      } catch (error) {
        notice(error.message);
      } finally {
        $('auth').disabled = false;
      }
    };
  } else {
    admin = true;
    $('workspace').hidden = false;
    storage.watch(receive);
  }
} catch (error) {
  notice('Could not open the app. ' + error.message);
}
