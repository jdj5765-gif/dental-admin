-- Keep historical director accounts readable without allowing new ones.
create function dental_hr.reject_new_director_role()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.role = 'director' then
    if tg_op = 'INSERT' then
      raise exception '원장 권한은 더 이상 사용할 수 없습니다.';
    end if;
    if old.role is distinct from new.role then
      raise exception '원장 권한은 더 이상 사용할 수 없습니다.';
    end if;
  end if;
  return new;
end;
$$;

create trigger users_reject_new_director_role
before insert or update of role on dental_hr.users
for each row execute function dental_hr.reject_new_director_role();

revoke all on function dental_hr.reject_new_director_role() from public, anon, authenticated;
