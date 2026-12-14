"use client";

import { createContext, useContext } from "react";

import { ALL_ON, type StoreFeatures } from "@/lib/platform/store-feature-list";

/** What the super admin left on for this store. The API refuses the rest too; the screens only hide it. */
export const FeaturesContext = createContext<StoreFeatures>(ALL_ON);
export const useStoreFeatures = () => useContext(FeaturesContext);
