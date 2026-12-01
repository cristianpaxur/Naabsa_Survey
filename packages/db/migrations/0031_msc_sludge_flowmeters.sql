-- Activate the revised MSC workbook mapping for new reports.
-- Deploy readers with legacy_layout and excel_percentage support first.
do $migration$
declare
  rt record;
  previous public.report_specs%rowtype;
  corrected jsonb;
  previous_fields jsonb;
  current_fields jsonb;
  legacy_fields jsonb;
  field_name text;
  old_field jsonb;
  field_update jsonb;
  next_version integer;
  new_id uuid;
  updates constant jsonb := $fields$
  {
    "sludge_disposed": {
      "sheet":"Sludge","cell":"K39","type":"number","decimals":3,"unit":"m³",
      "label":"Quantidade de sludge descartada — tanques","section":"Sludge"
    },
    "retained_chief": {
      "sheet":"Sludge","cell":"D37","type":"number","decimals":3,"unit":"m³",
      "label":"Retido após descarga — comandante","section":"Sludge"
    },
    "retained_after_discharge": {
      "sheet":"Sludge","cell":"I27","type":"number","decimals":3,"unit":"m³",
      "label":"Retido após descarga — surveyor","section":"Sludge"
    },
    "sludge_rate_surveyor": {
      "sheet":"Sludge","cell":"D45","type":"number","decimals":2,"unit":"%","excel_percentage":true,
      "label":"Taxa de sludge — surveyor","section":"Sludge"
    },
    "flowmeter_logbook_total": {
      "sheet":"LOG Audit","cell":"E41","type":"number","decimals":3,"unit":"mt",
      "label":"Total logbook","section":"Flowmeter"
    },
    "flowmeter_total": {
      "sheet":"LOG Audit","cell":"E42","type":"number","decimals":3,"unit":"mt",
      "label":"Total flowmeter","section":"Flowmeter"
    },
    "flowmeter_difference": {
      "sheet":"LOG Audit","cell":"E43","type":"number","decimals":3,"unit":"mt",
      "label":"Diferença flowmeter","section":"Flowmeter"
    },
    "flowmeter_accuracy": {
      "sheet":"LOG Audit","cell":"E44","type":"number","decimals":2,"unit":"%","excel_percentage":true,
      "label":"Acurácia flowmeter","section":"Flowmeter"
    },
    "sludge_pumping_rate": {
      "sheet":"Sludge","cell":"E55","type":"number","decimals":2,"unit":"m³/h",
      "label":"Vazão de bombeamento de sludge","section":"Sludge"
    },
    "flowmeter_surveyor_total": {
      "sheet":"Sludge","cell":"D42","type":"number","decimals":3,"unit":"mt",
      "label":"Total flowmeter (Surveyor)","section":"Flowmeter"
    },
    "consumption_flowmeter_difference": {
      "sheet":"Sludge","cell":"D43","type":"number","decimals":3,"unit":"mt",
      "label":"Diferença consumo/flowmeter (Surveyor)","section":"Flowmeter"
    },
    "consumption_flowmeter_percentage": {
      "sheet":"Sludge","cell":"D44","type":"number","decimals":2,"unit":"%","excel_percentage":true,
      "label":"Percentual da diferença do flowmeter (Surveyor)","section":"Flowmeter"
    }
  }
  $fields$::jsonb;
  legacy_fingerprints constant jsonb := '[
    {"sheet":"LOG Audit","cell":"B36","expect":"Per Logbook"},
    {"sheet":"LOG Audit","cell":"B37","expect":"Per Flowmeter"},
    {"sheet":"LOG Audit","cell":"B38","expect":"Flowmeter Discrepancy"},
    {"sheet":"LOG Audit","cell":"B42","expect":"REMARKS:"}
  ]'::jsonb;
begin
  for rt in select * from public.report_types where slug = 'msc' for update loop
    select * into previous from public.report_specs
    where id = rt.active_spec_id and report_type_id = rt.id;
    if not found then raise exception 'MSC active spec is missing'; end if;

    previous_fields := previous.spec #> '{source,common,fields}';
    current_fields := previous_fields - 'sludge_difference_surveyor';
    legacy_fields := coalesce(previous.spec #> '{source,legacy_layout,fields}', '{}'::jsonb);
    if previous_fields ? 'sludge_difference_surveyor' then
      legacy_fields := legacy_fields || jsonb_build_object('sludge_difference_surveyor',
        previous_fields -> 'sludge_difference_surveyor');
    end if;
    for field_name, field_update in select key, value from jsonb_each(updates) loop
      old_field := previous_fields -> field_name;
      if not (legacy_fields ? field_name) then
        legacy_fields := legacy_fields || jsonb_build_object(field_name, old_field);
      end if;
      if old_field->>'type' = 'number' then
        field_update := field_update || (old_field - array['sheet','cell','row_anchor','decimals','excel_percentage']);
      end if;
      current_fields := current_fields || jsonb_build_object(field_name, field_update);
    end loop;

    corrected := jsonb_set(previous.spec, '{source,common,fields}', current_fields);
    corrected := jsonb_set(corrected, '{source,legacy_layout}', jsonb_build_object(
      'fingerprints',legacy_fingerprints,'fields',legacy_fields));
    if corrected = previous.spec then continue; end if;

    select coalesce(max(version), 0) + 1 into next_version
    from public.report_specs where report_type_id = rt.id;
    corrected := jsonb_set(corrected, '{version}', to_jsonb(next_version));
    insert into public.report_specs(report_type_id,version,spec)
    values(rt.id,next_version,corrected) returning id into new_id;
    update public.report_types set active_spec_id = new_id where id = rt.id;
    insert into public.audit_log(action,payload) values('msc_sludge_flowmeter_sources_added',
      jsonb_build_object('previous_spec_id',previous.id,'spec_id',new_id,'version',next_version));
  end loop;
end;
$migration$;
