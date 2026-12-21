// Grants administrator access only inside the named isolated local Docker database.
const { spawnSync } = require("node:child_process");
const email = process.argv[2];
if (!email || process.argv.length !== 3 || !/^[^\s@]+@[^\s@]+$/.test(email)) {
  throw new Error("Usage: node bootstrap-admin.cjs <confirmed-fictional-test-email>");
}
const docker = "C:\\Users\\Benjamin\\AppData\\Local\\Programs\\DockerDesktop\\resources\\bin\\docker.exe";
const query = `
insert into public.education_platform_admins(user_id)
select u.id from auth.users u join public.education_accounts e on e.user_id=u.id
where lower(u.email)=lower(:'email') and u.email_confirmed_at is not null
on conflict do nothing;
select count(*) from public.education_platform_admins a
join auth.users u on u.id=a.user_id join public.education_accounts e on e.user_id=u.id
where lower(u.email)=lower(:'email') and u.email_confirmed_at is not null;
`;
const result = spawnSync(docker, ["exec", "-i", "supabase_db_education-local-supabase", "psql",
  "-qAt", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-v", "email=" + email],
{ input: query, encoding: "utf8" });
if (result.status !== 0) throw new Error("Local administrator setup failed: " + result.stderr);
if (result.stdout.trim() !== "1") throw new Error("No confirmed Educational test account found for that email.");
console.log("Confirmed fictional account is an administrator in the local development database.");
