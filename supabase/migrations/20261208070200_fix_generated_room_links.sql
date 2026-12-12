create or replace function public.generate_room_link()
returns text
language plpgsql
set search_path = ''
as $$
DECLARE
    alphabet CONSTANT text :=
        '0123456789abcdefghijklmnopqrstuvwxyz-';
    result text;
    b integer;
    alphabet_size integer;
BEGIN
    LOOP
        result := '';

        WHILE length(result) < 8 LOOP
            -- The room link constraint permits hyphens only inside the slug.
            alphabet_size := CASE WHEN length(result) IN (0, 7) THEN 36 ELSE 37 END;
            b := get_byte(extensions.gen_random_bytes(1), 0);

            IF b < 256 - (256 % alphabet_size) THEN
                result := result ||
                    substr(alphabet, (b % alphabet_size) + 1, 1);
            END IF;
        END LOOP;

        IF lower(result) NOT IN ('my-rooms', 'game-demo') THEN
            RETURN result;
        END IF;
    END LOOP;
END;
$$;
