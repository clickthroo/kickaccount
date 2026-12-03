-- KickAccount now reads Kickio through the kickaccount-export Edge Function,
-- so the kickaccount_reader database login is no longer used. Switch it off
-- and drop its password. The role itself stays (it owns no objects; its
-- SELECT grants on the kickaccount views are harmless without a login).
alter role kickaccount_reader nologin password null;
