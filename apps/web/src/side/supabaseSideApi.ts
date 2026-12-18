import type { SupabaseClient } from '@supabase/supabase-js';
import { SideError, type MemberSideStat, type SideGamesApi, type SideState } from './sideApi.ts';

/** Side games over Supabase. `ready` signs in first where needed (the volunteers' anonymous session). */
export function createSupabaseSideApi(db: SupabaseClient, ready: () => Promise<void> = async () => {}): SideGamesApi {
  const call = async <T>(fn: string, args: Record<string, unknown>): Promise<T> => {
    await ready();
    const { data, error } = await db.rpc(fn, args);
    if (error) throw new SideError(error.message);
    return data as T;
  };
  return {
    state: (eventId) => call<SideState>('side_games_state', { p_event: eventId }),
    saveGame: (eventId, gameId, input) => call<string>('save_side_game', { p_event: eventId, p_game: gameId, p: input }),
    setStatus: (gameId, status) => call('set_side_game_status', { p_game: gameId, p_status: status }),
    deleteGame: (gameId) => call('delete_side_game', { p_game: gameId }),
    addPlayer: (gameId, player) => call<string>('add_side_player', { p_game: gameId, p: player }),
    recordPayment: (gameId, playerId, amount, method, note) =>
      call('record_side_payment', { p_game: gameId, p_player: playerId, p_amount: amount, p_method: method, p_note: note ?? null }),
    recordTry: (gameId, playerId, score) => call('record_side_try', { p_game: gameId, p_player: playerId, p_score: score }),
    startRound: (gameId, playerIds) => call<string>('start_side_round', { p_game: gameId, p_players: playerIds }),
    markRound: (roundId, playerId, action) => call('mark_side_round', { p_round: roundId, p_player: playerId, p_action: action }),
    deleteRound: (roundId) => call('delete_side_round', { p_round: roundId }),
    deleteTry: (tryId) => call('delete_side_try', { p_try: tryId }),
    deletePayment: (paymentId) => call('delete_side_payment', { p_payment: paymentId }),
    deletePlayer: (playerId) => call('delete_side_player', { p_player: playerId }),
    memberStats: (club) => call<MemberSideStat[]>('side_game_member_stats', { p_team: club }),
  };
}
