// Server-only factory for the pinned, installed Postgres.js driver.
// No client-side imports. No live connection is opened until query is called.
// The production configuration always verifies the database TLS certificate.
import postgres from 'postgres';
import {createCredentialDatabase} from './credential-database.mjs';
export function createProductionCredentialDatabase({env=process.env,reuseClient=false}={}){
 return createCredentialDatabase({env,clientFactory:postgres,reuseClient});
}
