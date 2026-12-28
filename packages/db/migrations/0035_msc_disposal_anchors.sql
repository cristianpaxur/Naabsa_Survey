-- New MSC reports only. Saved reports keep their immutable spec and data.
do $msc$
declare
  t public.report_types%rowtype;
  old_spec public.report_specs%rowtype;
  updated jsonb;
  key_name text;
  mapping jsonb;
  field_path text[];
  legacy_path text[];
  field jsonb;
  next_version integer;
  new_id uuid;
begin
  select * into t from public.report_types where slug = 'msc' for update;
  if not found then return; end if;
  select * into strict old_spec from public.report_specs
    where id = t.active_spec_id and report_type_id = t.id;
  updated := old_spec.spec;

  for key_name, mapping in select * from jsonb_each($map$ {
    "sludge_disposed":{"old":"K39","cell":"K27","row_anchor":{"range":"B17:B30","expect":"TOTAL"}},
    "retained_chief":{"old":"D37","cell":"D37","row_anchor":{"range":"B26:B40","expect":"Sludge retained aft actual disposal"}}
  }$map$::jsonb) loop
    field_path := array['source','common','fields',key_name];
    legacy_path := array['source','legacy_layout','fields',key_name];
    field := updated #> field_path;
    -- Only change the fixed sources installed by 0031.
    if field @> '{"sheet":"Sludge","type":"number"}'::jsonb
      and field->>'cell' = mapping->>'old' and not (field ? 'row_anchor') then
      updated := jsonb_set(updated, field_path, field || (mapping - 'old'));
    end if;
    -- A null override from 0031 disables extraction. Inherit the shared
    -- anchored source instead. Keep explicit legacy mappings (including 0027).
    if updated #> legacy_path = 'null'::jsonb
      and updated #> field_path @> ((mapping - 'old') || '{"sheet":"Sludge","type":"number"}'::jsonb) then
      updated := updated #- legacy_path;
    end if;
  end loop;
  if updated = old_spec.spec then return; end if;

  select max(version) + 1 into next_version from public.report_specs where report_type_id = t.id;
  updated := jsonb_set(updated, '{version}', to_jsonb(next_version));
  insert into public.report_specs(report_type_id, version, spec)
    values(t.id, next_version, updated) returning id into new_id;
  update public.report_types set active_spec_id = new_id where id = t.id;
  insert into public.audit_log(action, payload) values ('msc_disposal_anchors_activated',
    jsonb_build_object('previous_spec_id',old_spec.id,'spec_id',new_id,'version',next_version));
end;
$msc$;
