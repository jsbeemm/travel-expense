export function loginEmail(value) {
  const username = value.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username)) {
    throw new Error('Use 3–32 letters, digits, periods, underscores, or hyphens, starting with a letter or digit.');
  }
  return username + '@login.travel-expense.invalid';
}

export function expenseForMember(trip, uid, expense) {
  const payer = trip.members?.[uid];
  if (!payer) throw new Error('Your account is not linked to this trip.');
  return { ...expense, payer, submittedBy: uid };
}
