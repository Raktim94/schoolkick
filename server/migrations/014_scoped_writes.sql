-- Two writes that used the unrestricted pool inside tenant requests now run in the tenant-scoped transaction instead.
grant update (upi_id, upi_name) on tenants to campusos_app;
grant update (status, attempts, next_attempt_at) on notifications to campusos_app;
