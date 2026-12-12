-- Profile creation now follows explicit email verification in the application.
-- Old signups and existing profiles remain untouched.
drop trigger if exists etb_create_signup_profile on auth.users;
drop function if exists private.etb_create_signup_profile();
