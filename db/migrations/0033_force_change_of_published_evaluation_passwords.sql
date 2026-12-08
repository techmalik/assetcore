-- ============================================================================
-- 0033: make the two NGML evaluation accounts choose their own password
-- ============================================================================
-- 0019 created paul.o@ngml.com and hayatu.s@ngml.com with a shared password
-- that is written in that migration and in the UAT notes, and 0020 made both
-- of them owners. Anyone who has read the repository or a release archive can
-- sign in as a System Admin for as long as that password stands.
--
-- This asks each of them for a new password at their next sign-in, and only
-- if the stored hash is still the one 0019 wrote: an account whose owner has
-- already changed it is left alone. Nobody is locked out; the current
-- password still signs them in once, straight into the change screen.
-- Idempotent.
-- ============================================================================

update public.users
   set must_change_password = true
 where (email = 'paul.o@ngml.com'   and password_hash = '$argon2id$v=19$m=65536,p=4,t=3$N/+94OuH2UdpjHHHRsT2JA$krh9IXOOZG6Uk58FOkWLIFziQqIKJyZ6FFZPSj6xbs8')
    or (email = 'hayatu.s@ngml.com' and password_hash = '$argon2id$v=19$m=65536,p=4,t=3$Px6aTb22tD5Bpvgaa1CUog$Ee0DXEv6dYkJTB4CxrVyE7ZGmlc+Cadz7cc8BpHuSkI');
