/**
 * Imported right after ./testEnv by verify-google-handoff: switches Google
 * sign-in on with fake credentials. Nothing reaches Google — the script
 * answers Google's two endpoints itself.
 */
process.env.GOOGLE_CLIENT_ID = 'verify-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'verify-client-secret';
process.env.FRONTEND_URL = 'http://localhost:3000';
process.env.API_URL = 'http://localhost:4000';
export {};
