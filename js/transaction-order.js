const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function paymentTime(tx, date) {
  const parts = String(date || "").match(ISO_DATE);
  if (!parts) return null;
  const [, year, month, day] = parts;
  const dateInDescription = `${day}.${month}.${year}`;
  const pattern = new RegExp(`(?:^|[^\\d])${escapeRegExp(dateInDescription)}\\s+((?:[01]\\d|2[0-3]):[0-5]\\d)(?::[0-5]\\d)?(?=$|[^\\d])`);
  const match = String(tx?.description || "").match(pattern);
  return match ? match[1] : null;
}

function transactionSortKey(tx) {
  const date = String(tx?.date || "").slice(0, 10);
  const match = date.match(ISO_DATE);
  if (!match || !Number.isFinite(Date.parse(`${date}T00:00:00`))) {
    const createdAt = Date.parse(tx?.created || "");
    return { date: "", time: Number.isFinite(createdAt) ? createdAt : Number.NEGATIVE_INFINITY };
  }

  const time = paymentTime(tx, date);
  if (time) {
    const timestamp = Date.parse(`${date}T${time}:00`);
    if (Number.isFinite(timestamp)) return { date, time: timestamp };
  }

  // A missing payment time falls back to the row's recorded creation timestamp.
  const createdAt = Date.parse(tx?.created || "");
  return { date, time: Number.isFinite(createdAt) ? createdAt : Number.NEGATIVE_INFINITY };
}

export function sortTransactionsByDateTime(transactions) {
  return [...(transactions || [])].sort((a, b) => {
    const left = transactionSortKey(a);
    const right = transactionSortKey(b);
    if (left.date !== right.date) return right.date.localeCompare(left.date);
    return right.time - left.time;
  });
}
