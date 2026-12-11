UPDATE settings SET value = json_set(value, '$.gift_cards_on', json('true')) WHERE key = 'store' AND json_valid(value) AND json_type(value, '$.gift_cards_on') IS NULL;
