-- Users an owner created with a password: they choose their own at first
-- sign-in, after two-step verification.
alter table accounting.app_users
  add column must_change_password boolean not null default false;
