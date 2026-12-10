import { summarize } from './ledger.mjs';
import { connect } from './persistence.mjs';

const $ = id => document.getElementById(id);
const money = amount => new Intl.NumberFormat('my-MM').format(amount) + ' ကျပ်';
const uuid = () => crypto.randomUUID();
let trips = [];
let selected = '';
let newlyCreated = '';
let account;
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

function render() {
  const trip = trips.find(item => item.id === selected) || trips[0];
  selected = trip?.id || '';
  $('trip').replaceChildren(...(trips.length
    ? trips.map(item => new Option(item.title, item.id))
    : [new Option('ခရီးစဉ် မရှိသေးပါ', '')]));
  $('trip').value = selected;
  $('details').hidden = !trip;
  if (!trip) return;

  const { total, people, due } = summarize(trip);
  const names = new Map(trip.people.map(person => [person.id, person.name]));
  $('total').textContent = money(total);
  $('count').textContent = new Intl.NumberFormat('my-MM').format(people.length);
  $('paid').textContent = money(trip.payments.reduce((sum, payment) => sum + payment.amount, 0));
  $('remaining').textContent = money(due.reduce((sum, payment) => sum + payment.amount, 0));
  showRows('people', people.map(person => row(
    person.name,
    'စိုက်ရှင်းထားငွေ ' + money(person.paid) + ' · ' + (
      person.balance > 0 ? 'ရရန် ' + money(person.balance)
        : person.balance < 0 ? 'ပေးရန် ' + money(-person.balance) : 'လက်ကျန်မရှိ'
    ),
    'ကျသင့်ငွေ ' + money(person.share),
  )), 'ခရီးသွားသူ မထည့်ရသေးပါ။');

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

  showRows('expenses', [...trip.expenses].reverse().map(expense => row(
    expense.title,
    'ငွေရှင်းသူ ' + names.get(expense.payer) + ' · အတွက် ' + expense.for.map(id => names.get(id)).join(', '),
    money(expense.amount),
  )), 'အသုံးစရိတ် မရှိသေးပါ။');
  const route = payment => names.get(payment.from) + ' → ' + names.get(payment.to);
  showRows('due', due.map(payment => {
    const item = row(route(payment), 'ပေးဖို့ကျန်ငွေ', money(payment.amount));
    const form = element('form');
    const amount = element('input');
    Object.assign(amount, { type: 'number', min: '1', max: String(payment.amount), value: String(payment.amount), required: true });
    amount.setAttribute('aria-label', route(payment) + ' ပေးပြီးငွေ (ကျပ်)');
    form.append(amount, element('button', 'ပေးပြီး မှတ်မယ်'));
    form.onsubmit = event => {
      event.preventDefault();
      const value = amount.valueAsNumber;
      const id = uuid();
      save(trip.id, current => {
        const outstanding = summarize(current).due.find(item => item.from === payment.from && item.to === payment.to);
        if (!Number.isSafeInteger(value) || value < 1 || value > (outstanding?.amount || 0)) {
          throw new Error('လက်ကျန်ငွေ ပြောင်းသွားပါပြီ။ ပမာဏကို ပြန်စစ်ပါ။');
        }
        return { ...current, payments: [...current.payments, { from: payment.from, to: payment.to, amount: value, id }] };
      }, null, event.submitter);
    };
    item.append(form);
    return item;
  }), 'ပေးဖို့ကျန်ငွေ မရှိပါ။');
  showRows('payments', [...trip.payments].reverse().map(payment => row(
    route(payment), 'ပေးပြီး', money(payment.amount),
  )), 'ပေးပြီးငွေ မှတ်တမ်း မရှိသေးပါ။');
}

async function save(id, update, form, button) {
  if (busy) return;
  busy = true;
  if (button) button.disabled = true;
  notice();
  try {
    const items = await storage.change(id, update, account);
    if (form?.id === 'new-trip') newlyCreated = id;
    form?.reset();
    if (items) receive(items);
    else receive(trips);
  } catch (error) {
    notice('သိမ်းမရပါ။ ' + error.message);
  } finally {
    busy = false;
    if (button) button.disabled = false;
  }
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
  if (!title) return notice('ခရီးစဉ်အမည် ထည့်ပါ။');
  const id = uuid();
  const trip = { id, title, created: Date.now(), people: [], expenses: [], payments: [] };
  save(id, () => trip, form, button);
});

bindForm('new-person', (data, form, button) => {
  const name = data.get('person').trim();
  if (!name) return notice('ခရီးသွားသူအမည် ထည့်ပါ။');
  const person = { id: uuid(), name };
  save(selected, trip => {
    if (trip.people.some(item => item.name === name)) throw new Error('ဒီအမည် ရှိပြီးသားပါ။');
    return { ...trip, people: [...trip.people, person] };
  }, form, button);
});

bindForm('new-expense', (data, form, button) => {
  const title = data.get('title').trim();
  const amount = Number(data.get('amount'));
  const beneficiaries = data.getAll('beneficiary');
  const payer = data.get('payer');
  if (!title || !beneficiaries.length) return notice('အသုံးစရိတ်အမည်နဲ့ ကျသင့်မယ့်သူကို ထည့်ပါ။');
  if (!Number.isSafeInteger(amount) || amount < 1 || amount > 999999999) return notice('ငွေပမာဏ စစ်ပေးပါ။');
  const expense = { id: uuid(), title, amount, payer, for: beneficiaries };
  save(selected, trip => ({ ...trip, expenses: [...trip.expenses, expense] }), form, button);
});

$('trip').onchange = () => {
  selected = $('trip').value;
  $('new-expense').reset();
  $('new-person').reset();
  notice();
  render();
};

function watch(user) {
  unsubscribe?.();
  account = user;
  selected = '';
  newlyCreated = '';
  receive([]);
  $('auth').textContent = user ? 'အကောင့်ထွက်မယ်' : 'Google ဖြင့် ဝင်မယ်';
  $('workspace').hidden = !user;
  if (user) unsubscribe = storage.watch(receive, error => notice(error.message), user);
}

try {
  storage = await connect();
  $('auth').hidden = !storage.signIn;
  $('storage').textContent = storage.signIn ? 'Firebase တွင် သိမ်းမည်' : 'စမ်းသုံးရန် · ဒီဘရောက်ဇာထဲတွင် သိမ်းထားမည်';
  if (storage.signIn) {
    storage.observeAccount(watch);
    $('auth').onclick = async () => {
      $('auth').disabled = true;
      notice();
      try {
        if (account) await storage.signOut();
        else await storage.signIn();
      } catch (error) {
        notice(error.message);
      } finally {
        $('auth').disabled = false;
      }
    };
  } else {
    $('workspace').hidden = false;
    storage.watch(receive);
  }
} catch (error) {
  notice('အက်ပ် ဖွင့်မရပါ။ ' + error.message);
}
