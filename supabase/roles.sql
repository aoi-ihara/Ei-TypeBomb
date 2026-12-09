-- Role options and membership verified on both hosted projects.
-- Credentials for the LOGIN role are provisioned per environment.
do $$
begin
    if not exists (select from pg_roles where rolname = 'etb_server') then
        create role etb_server nologin noinherit nosuperuser nocreatedb nocreaterole
            noreplication nobypassrls connection limit -1;
    end if;
    if not exists (select from pg_roles where rolname = 'etb_mcp_beta') then
        create role etb_mcp_beta login inherit nosuperuser nocreatedb nocreaterole
            noreplication nobypassrls connection limit -1;
    end if;
end;
$$;
-- PostgreSQL 17 records the CREATEROLE creator's admin-only membership
-- automatically (ADMIN true, INHERIT false, SET false).
