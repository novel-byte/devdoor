/**
 * Removes secret values from text before it is shown or logged: the values of
 * environment variables whose names look secret (SECRET, PASSWORD, TOKEN, KEY,
 * CREDENTIAL) and passwords inside connection URLs such as
 * postgres://user:password@host/db.
 */
export function redactSecrets(text: string, env: NodeJS.ProcessEnv = process.env, extra: Array<string | undefined> = []): string {
  const values = new Set<string>();
  for (const [name, value] of Object.entries(env)) {
    if (value && value.length >= 8 && /SECRET|PASSWORD|PASSWD|TOKEN|KEY|CREDENTIAL/i.test(name)) values.add(value);
  }
  for (const v of extra) if (v && v.length >= 8) values.add(v);
  let out = text;
  for (const v of [...values].sort((a, b) => b.length - a.length)) out = out.split(v).join("[redacted]");
  return out.replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+@/gi, "$1[redacted]@");
}
