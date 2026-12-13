// r***@example.com: enough to tell accounts apart, not enough to write to them
export const maskEmail = (email: string) => `${email.slice(0, 1)}***${email.slice(email.lastIndexOf('@'))}`;
