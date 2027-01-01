/**
 * Compare without case, because Loops returns addresses in lowercase,
 * while a token of a new contact keeps the address as typed in the form.
 */
export function isSameEmail(first: string, second: string): boolean {
  return first.toLowerCase() === second.toLowerCase();
}
