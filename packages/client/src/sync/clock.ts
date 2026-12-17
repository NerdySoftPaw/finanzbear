// Timestamps for last-writer-wins: `<millis, 13 digits>-<counter, 4 digits>-<clientId>`.
// They sort lexicographically, are strictly increasing per device and unique
// across devices (clientId), so ties are decided deterministically.

const CLIENT_KEY = "finanzbear.clientId";

function clientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_KEY);
    if (!id) {
      id = crypto.randomUUID().slice(0, 8);
      localStorage.setItem(CLIENT_KEY, id);
    }
    return id;
  } catch {
    return crypto.randomUUID().slice(0, 8);
  }
}

const id = clientId();
let lastMillis = 0;
let counter = 0;

export function nextTs(): string {
  const now = Date.now();
  if (now > lastMillis) {
    lastMillis = now;
    counter = 0;
  } else {
    counter += 1;
  }
  return `${String(lastMillis).padStart(13, "0")}-${String(counter).padStart(4, "0")}-${id}`;
}

export const newOpId = () => crypto.randomUUID();
