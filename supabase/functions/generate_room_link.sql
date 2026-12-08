DECLARE
    alphabet CONSTANT text :=
        '0123456789abcdefghijklmnopqrstuvwxyz-';
    result text;
    b integer;
BEGIN
    LOOP
        result := '';

        WHILE length(result) < 8 LOOP
            b := get_byte(extensions.gen_random_bytes(1), 0);

            IF b < 222 THEN
                result := result ||
                    substr(alphabet, (b % 37) + 1, 1);
            END IF;
        END LOOP;

        IF lower(result) NOT IN ('my-rooms', 'game-demo') THEN
            RETURN result;
        END IF;
    END LOOP;
END;
