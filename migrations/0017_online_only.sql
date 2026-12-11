UPDATE settings SET value = json_set(value, '$.online_only', json('true')) WHERE key = 'store' AND json_valid(value) AND json_type(value, '$.online_only') IS NULL;
UPDATE settings SET value = json_set(value, '$.returns', 'All sales are final.') WHERE key = 'policies' AND json_valid(value) AND json_extract(value, '$.returns') LIKE '%chosen just for you when you order%';
UPDATE products SET status = 'hidden' WHERE slug = 'test-purse-do-not-buy' AND name = 'Test Purse (do not buy)' AND status = 'live';
UPDATE settings SET value = (
  SELECT json_set(settings.value, '$.facts', json_group_array(json(CASE WHEN json_extract(f.value, '$.small') LIKE '%Race St%' THEN json_set(f.value, '$.small', 'Online boutique, shipped to your door') ELSE f.value END)))
  FROM json_each(settings.value, '$.facts') AS f
) WHERE key = 'about' AND json_valid(value) AND json_type(value, '$.facts') = 'array' AND json_array_length(value, '$.facts') > 0 AND value LIKE '%Race St%';
