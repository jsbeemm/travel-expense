export function summarize(trip) {
  const people = trip.people.map(person => ({ ...person, paid: 0, share: 0, sent: 0, received: 0 }));
  const byId = new Map(people.map(person => [person.id, person]));
  let total = 0;
  for (const expense of trip.expenses) {
    total += expense.amount;
    byId.get(expense.payer).paid += expense.amount;
    const base = Math.floor(expense.amount / expense.for.length);
    const remainder = expense.amount % expense.for.length;
    expense.for.forEach((id, index) => {
      byId.get(id).share += base + Number(index < remainder);
    });
  }
  for (const payment of trip.payments) {
    byId.get(payment.from).sent += payment.amount;
    byId.get(payment.to).received += payment.amount;
  }
  for (const person of people) {
    person.balance = person.paid - person.share + person.sent - person.received;
  }
  const debts = people.filter(p => p.balance < 0).map(p => ({ id: p.id, amount: -p.balance }));
  const credits = people.filter(p => p.balance > 0).map(p => ({ id: p.id, amount: p.balance }));
  const due = [];
  let debtor = 0;
  let creditor = 0;
  while (debtor < debts.length && creditor < credits.length) {
    const from = debts[debtor];
    const to = credits[creditor];
    const amount = Math.min(from.amount, to.amount);
    due.push({ from: from.id, to: to.id, amount });
    from.amount -= amount;
    to.amount -= amount;
    if (!from.amount) debtor++;
    if (!to.amount) creditor++;
  }
  return { total, people, due };
}
