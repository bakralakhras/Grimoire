'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createClient } = require('@supabase/supabase-js');
require('dotenv').config({ quiet: true });
async function connect() {
  const root = path.resolve(__dirname, '../..');
  const mobile = require('dotenv').parse(fs.readFileSync(path.join(root,'mobile/.env')));
  const url = mobile.EXPO_PUBLIC_SUPABASE_URL;
  const key = mobile.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  const file = path.join(process.env.APPDATA,'sanctum','auth-session.json');
  const client = createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
  const {data,error} = await client.auth.setSession(JSON.parse(fs.readFileSync(file,'utf8')));
  if (error || !data.session) throw Error(error?.message || 'Connect the desktop sync account first.');
  // Refreshing the saved session must not strand the installed desktop app.
  const temporary = file + '.verification.tmp';
  fs.writeFileSync(temporary,JSON.stringify({access_token:data.session.access_token,refresh_token:data.session.refresh_token}));
  fs.renameSync(temporary,file);
  const user = await client.auth.getUser();
  if (user.error || !user.data.user) throw Error(user.error?.message || 'Session unavailable.');
  return {client,user:user.data.user,url,key,session:data.session};
}
module.exports = {connect};
