export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/$/, '');

/** The API answers 426 to a client that doesn't send a contract at or above its minimum. */
export const CLIENT_CONTRACT_HEADER = 'X-Client-Contract';
export const CLIENT_CONTRACT = '4';
