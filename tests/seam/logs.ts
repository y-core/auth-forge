/** Each of `secrets` that appears anywhere in `records`. */
export function findLeakedSecrets(records: readonly unknown[], secrets: readonly string[]): string[] {
  const logged = JSON.stringify(records);
  return secrets.filter((secret) => logged.includes(secret));
}
