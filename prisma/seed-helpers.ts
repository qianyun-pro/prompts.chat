interface ExistingSeedUser {
  email: string;
}

export function isImportManagedAccount(
  username: string,
  account: ExistingSeedUser | null | undefined
): boolean {
  if (!account) return false;

  const normalizedUsername = username.trim().toLowerCase();
  const normalizedEmail = account.email.trim().toLowerCase();

  return normalizedEmail === `${normalizedUsername}@unclaimed.prompts.chat`
    || normalizedEmail === `${normalizedUsername}@prompts.chat`;
}
