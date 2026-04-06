/** Shared helpers to compare recovery vault fields (DB vs uploaded certificate). */

function toNumberArray(val) {
  if (val == null) return [];
  if (Array.isArray(val)) return val.map((x) => Number(x));
  if (typeof val.toJSON === 'function') {
    const json = val.toJSON();
    if (json?.data && Array.isArray(json.data)) return json.data.map((x) => Number(x));
  }
  if (val?.data && Array.isArray(val.data)) return val.data.map((x) => Number(x));
  if (typeof val === 'object' && typeof val.length === 'number') {
    const out = [];
    for (let i = 0; i < val.length; i++) out.push(Number(val[i]));
    return out;
  }
  return [Number(val)];
}

function arraysEqual(a, b) {
  const arrA = toNumberArray(a);
  const arrB = toNumberArray(b);
  if (arrA.length !== arrB.length) return false;
  for (let i = 0; i < arrA.length; i++) {
    const na = arrA[i];
    const nb = arrB[i];
    if (na !== nb && !(Number.isNaN(na) && Number.isNaN(nb))) return false;
  }
  return true;
}

function recoveryFileMatchesUserSecurity(recoveryFileSecurity, userSecurity) {
  if (!recoveryFileSecurity || !userSecurity) return false;
  return (
    arraysEqual(recoveryFileSecurity.salt, userSecurity.salt) &&
    arraysEqual(recoveryFileSecurity.recoveryVault, userSecurity.recoveryVault) &&
    arraysEqual(recoveryFileSecurity.vaultIv, userSecurity.vaultIv)
  );
}

module.exports = {
  toNumberArray,
  arraysEqual,
  recoveryFileMatchesUserSecurity,
};
