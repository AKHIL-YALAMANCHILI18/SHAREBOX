-- 00008_grant_service_role.sql
-- Explicitly grant schema and table privileges to service_role (Postgres 17 compatibility)
-- while keeping anon and authenticated strictly revoked per 00005_row_level_security.sql.

GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON TABLE rooms TO service_role;
GRANT ALL PRIVILEGES ON TABLE participants TO service_role;
GRANT ALL PRIVILEGES ON TABLE files TO service_role;
GRANT ALL PRIVILEGES ON TABLE upload_sessions TO service_role;
