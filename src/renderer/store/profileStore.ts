import { create } from "zustand";
import type { IShowProfile } from "../../shared/types";

interface ProfileState {
  profiles: IShowProfile[];
  loadProfiles: () => Promise<void>;
}

export const useProfileStore = create<ProfileState>((set) => ({
  profiles: [],
  loadProfiles: async () => {
    const profiles = await window.bridgeApi.getProfiles();
    set({ profiles });
  },
}));
