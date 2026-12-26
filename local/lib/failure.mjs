/** An error the relay answers with, in the hosted relay's shape. */
export const failure = (status, code, message, more = {}) => Object.assign(new Error(message), { status, code, more });
