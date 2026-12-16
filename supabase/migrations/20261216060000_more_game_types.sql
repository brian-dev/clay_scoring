-- More games: wobble trap, Whizbang (Texas 4-H / TPWD), super sporting, Compak sporting, 4-H Clover Clays.
-- Kept in its own migration: new enum values can't be used in the transaction that adds them.
alter type public.game_type add value if not exists 'wobble_trap';
alter type public.game_type add value if not exists 'whizbang';
alter type public.game_type add value if not exists 'super_sporting';
alter type public.game_type add value if not exists 'compak';
alter type public.game_type add value if not exists 'clover_clays';
