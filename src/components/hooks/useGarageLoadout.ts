'use client';

import { useCallback, useState } from 'react';
import { isAccessoryAvailable } from '../../game/data/accessories';
import { CARS, getCarPalette } from '../../game/data/cars';
import { applyCosmetics } from '../../game/data/cosmetics';
import { TIRES } from '../../game/data/tires';
import type { GameEngine } from '../../game/engine';
import { isAccessoryUnlocked, isGlassUnlocked, isRimUnlocked } from '../../game/garage';
import {
  carUnlockDef,
  isCarUnlocked,
  isGarageUnlocked,
  isTireUnlocked,
  isTrackUnlocked,
  tireUnlockDef,
  trackUnlockDef,
} from '../../game/progression';
import { areCarPreviewsWarmed, warmCarPreviews } from '../../game/render3d/preview';
import type { GarageFocus } from '../../game/render3d/garageRoom';
import { getTrack } from '../../game/track/tracks';
import type {
  AccessorySlot,
  CarId,
  CarPalette,
  LapCount,
  RaceRulesMode,
  SaveData,
  TireId,
  TrackId,
  WeatherMode,
} from '../../game/types';

function updateCarSlotMap<K extends string>(
  prevMap: Partial<Record<CarId, Partial<Record<K, string>>>> | undefined,
  carId: CarId,
  slot: K,
  value: string | null,
): Partial<Record<CarId, Partial<Record<K, string>>>> | undefined {
  const nextAll = { ...(prevMap ?? {}) };
  const nextCar: Partial<Record<K, string>> = { ...(nextAll[carId] ?? {}) };
  if (value == null) {
    delete nextCar[slot];
  } else {
    nextCar[slot] = value;
  }
  if (Object.keys(nextCar).length > 0) {
    nextAll[carId] = nextCar;
  } else {
    delete nextAll[carId];
  }
  return Object.keys(nextAll).length > 0 ? nextAll : undefined;
}

export function useGarageLoadout({
  engineRef,
  saveRef,
  commitSave,
  setAnnouncement,
  setScreen,
}: {
  engineRef: React.RefObject<GameEngine | null>;
  saveRef: React.RefObject<SaveData>;
  commitSave: (nextSave: SaveData) => void;
  setAnnouncement: (msg: string) => void;
  setScreen: (screen: 'title' | 'garage' | 'customize-grid' | 'customize') => void;
}) {
  const [customizeFrom, setCustomizeFrom] = useState<'title' | 'garage'>('title');

  const selectTrack = useCallback(
    (id: TrackId) => {
      if (!isTrackUnlocked(id, saveRef.current)) {
        const need = trackUnlockDef(id)?.level;
        setAnnouncement(need ? `Lintasan terkunci. Capai level ${need} untuk membukanya.` : 'Lintasan terkunci.');
        return;
      }
      if (id === saveRef.current.selectedTrackId) return;
      commitSave({ ...saveRef.current, selectedTrackId: id });
      setAnnouncement(`Lintasan ${getTrack(id).name} dipilih.`);
    },
    [commitSave, saveRef, setAnnouncement],
  );

  const selectLaps = useCallback(
    (laps: LapCount) => {
      commitSave({ ...saveRef.current, selectedLaps: laps });
    },
    [commitSave, saveRef],
  );

  const selectTire = useCallback(
    (id: TireId) => {
      if (!isTireUnlocked(id, saveRef.current)) {
        const need = tireUnlockDef(id)?.level;
        setAnnouncement(need ? `Ban terkunci. Capai level ${need} untuk membukanya.` : 'Ban terkunci.');
        return;
      }
      const nextSave: SaveData = { ...saveRef.current };
      if (id === 'standard') delete nextSave.selectedTire;
      else nextSave.selectedTire = id;
      commitSave(nextSave);
      setAnnouncement(`Ban ${TIRES[id].name} dipasang.`);
    },
    [commitSave, saveRef, setAnnouncement],
  );

  const selectWeather = useCallback(
    (mode: WeatherMode) => {
      const nextSave: SaveData = { ...saveRef.current };
      if (mode === 'clear') delete nextSave.selectedWeather;
      else nextSave.selectedWeather = mode;
      commitSave(nextSave);
    },
    [commitSave, saveRef],
  );

  const selectRulesMode = useCallback(
    (mode: RaceRulesMode) => {
      const nextSave: SaveData = { ...saveRef.current };
      if (mode === 'classic') delete nextSave.selectedRulesMode;
      else nextSave.selectedRulesMode = mode;
      commitSave(nextSave);
    },
    [commitSave, saveRef],
  );

  const selectCar = useCallback(
    (id: CarId) => {
      if (!isCarUnlocked(id, saveRef.current)) {
        const need = carUnlockDef(id)?.level;
        setAnnouncement(need ? `Mobil terkunci. Capai level ${need} untuk membukanya.` : 'Mobil terkunci.');
        return;
      }
      commitSave({ ...saveRef.current, selectedCarId: id });
    },
    [commitSave, saveRef, setAnnouncement],
  );

  const selectCarColor = useCallback(
    (id: CarId, colorIndex: number) => {
      commitSave({
        ...saveRef.current,
        selectedColors: {
          ...(saveRef.current.selectedColors ?? {}),
          [id]: colorIndex,
        },
      });
    },
    [commitSave, saveRef],
  );

  const selectCosmetic = useCallback(
    (carId: CarId, slot: 'rim' | 'glass', id: string | null) => {
      if (id != null) {
        const ok =
          slot === 'rim'
            ? isRimUnlocked(carId, id, saveRef.current)
            : isGlassUnlocked(carId, id, saveRef.current);
        if (!ok) return;
      }
      const nextMap = updateCarSlotMap(saveRef.current.cosmetics, carId, slot, id);
      const nextSave: SaveData = { ...saveRef.current };
      if (nextMap) nextSave.cosmetics = nextMap;
      else delete nextSave.cosmetics;
      commitSave(nextSave);
    },
    [commitSave, saveRef],
  );

  const selectAccessory = useCallback(
    (carId: CarId, slot: AccessorySlot, id: string | null) => {
      if (id != null && (!isAccessoryAvailable(carId, id) || !isAccessoryUnlocked(carId, id, saveRef.current))) {
        return;
      }
      const nextMap = updateCarSlotMap(saveRef.current.accessories, carId, slot, id);
      const nextSave: SaveData = { ...saveRef.current };
      if (nextMap) nextSave.accessories = nextMap;
      else delete nextSave.accessories;
      commitSave(nextSave);
    },
    [commitSave, saveRef],
  );

  const enterGarageScreen = useCallback(
    (target: 'garage' | 'customize-grid') => {
      const currentSave = saveRef.current;
      const cId = currentSave.selectedCarId;
      const cIdx = currentSave.selectedColors?.[cId] ?? 0;
      const palette = applyCosmetics(
        getCarPalette(cId, cIdx),
        currentSave.cosmetics?.[cId],
        currentSave.accessories?.[cId],
      );
      engineRef.current?.enterGarage(cId, palette, CARS[cId].number ?? 1, 'overview');

      const entries = Object.values(CARS).map((car) => ({ car, number: car.number ?? 1 }));
      if (!areCarPreviewsWarmed(entries)) {
        void warmCarPreviews(entries);
      }
      setScreen(target);
    },
    [engineRef, saveRef, setScreen],
  );

  const openCustomize = useCallback(
    (from: 'title' | 'garage') => {
      if (!isGarageUnlocked(saveRef.current)) {
        setAnnouncement('Garasi terkunci. Capai level 3 untuk membukanya.');
        return;
      }
      setCustomizeFrom(from);
      enterGarageScreen('customize-grid');
    },
    [enterGarageScreen, saveRef, setAnnouncement],
  );

  const openCustomizeDetail = useCallback(
    (carId: CarId) => {
      selectCar(carId);
      setScreen('customize');
    },
    [selectCar, setScreen],
  );

  const closeCustomizeDetail = useCallback(() => setScreen('customize-grid'), [setScreen]);
  const closeCustomizeGrid = useCallback(() => setScreen(customizeFrom), [customizeFrom, setScreen]);

  const handleGarageShowcase = useCallback(
    (showcase: { carId: CarId; palette: CarPalette; number: number }) => {
      engineRef.current?.updateGarageCar(showcase.carId, showcase.palette, showcase.number);
    },
    [engineRef],
  );

  const handleGarageFocus = useCallback(
    (focus: GarageFocus) => {
      engineRef.current?.setGarageFocus(focus);
    },
    [engineRef],
  );

  const handleGarageOrbit = useCallback(
    (deltaYaw: number, deltaPitch: number) => {
      engineRef.current?.orbitGarage(deltaYaw, deltaPitch);
    },
    [engineRef],
  );

  return {
    customizeFrom,
    selectTrack,
    selectLaps,
    selectTire,
    selectWeather,
    selectRulesMode,
    selectCar,
    selectCarColor,
    selectCosmetic,
    selectAccessory,
    enterGarageScreen,
    openCustomize,
    openCustomizeDetail,
    closeCustomizeDetail,
    closeCustomizeGrid,
    handleGarageShowcase,
    handleGarageFocus,
    handleGarageOrbit,
  };
}
