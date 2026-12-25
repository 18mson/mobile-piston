# Voxel Race Migration Audit

Baseline: `voxel-b` commit `5c6a634`.

## Current state

The new `voxel-race` project still contains the original compatibility runtime
as a compatibility baseline. The old maps are intentionally not deleted yet.

## Map dependency groups

### Direct map registry

- `src/game/track/tracks.ts`
- `src/game/types.ts`
- `src/game/track/lerengKopi.ts`
- `src/game/track/pelabuhan.ts`
- `src/game/track/rimbaLumpur.ts`
- `src/game/track/tougeHaruna.ts`
- `src/game/track/pulauPantai.ts`

### Runtime selection and UI

- `src/components/GameApp.tsx`
- `src/components/GameScreenLayer.tsx`
- `src/components/screens/TrackSelectScreen.tsx`
- `src/components/screens/multiplayer/LobbyRoomView.tsx`
- `src/components/hooks/useGarageLoadout.ts`
- `src/components/hooks/useMultiplayerController.ts`

### Persistence and records

- `src/game/save.ts`
- `src/game/progression.ts`
- `src/game/records.ts`
- `src/game/customTrack.ts`
- `src/game/voxel/editorController.ts`

### Online protocol

- `src/game/net/client.ts`
- `src/game/net/peerClient.ts`
- `src/game/net/roomDirectory.ts`
- `server/room.ts`
- `src/game/types.ts` race and room packet definitions

### Tests coupled to old maps

- `tests/racing-line.test.ts`
- `tests/voxel-core.test.ts`
- `tests/voxel-nav.test.ts`
- `tests/pulau-pantai.test.ts`
- `tests/arcade.test.ts`
- `tests/sim.test.ts`

## New course boundary

The first new boundary is `src/game/course/`:

- `courseTypes.ts` contains sector, landmark, route, and course contracts;
- `voxelAscent.ts` contains the first Crownline Mountain data;
- `tests/course.test.ts` verifies sector order, landmark coverage, route risk, and
  elevation shape.

This boundary deliberately does not import the old track registry. It can be wired
to a world query or route adapter without making the old maps part of the new
course definition.

## Migration rule

Do not remove an old map until all of its imports have moved to one of these
boundaries:

1. course and sector data;
2. voxel world generation;
3. compatibility-only test fixtures;
4. a deliberately retained legacy adapter.

The next implementation step is a route adapter that converts a course route into
the simulation-facing world query while preserving elevation. Until that adapter
exists, the old `Track` and `SplineWorldQuery` remain the active runtime path.

The route adapter now exists in `src/game/course/courseTrackAdapter.ts`. It can
create both an elevated `Track` and a voxel-backed `VoxelWorldQuery`. The engine
also exposes `setCourse()` and `startCourseRace()` as an explicit integration
boundary. The legacy UI still uses the old track selector until a dedicated
course briefing screen replaces it.

