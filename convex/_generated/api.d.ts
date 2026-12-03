/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as crons from "../crons.js";
import type * as emails from "../emails.js";
import type * as events from "../events.js";
import type * as gmail from "../gmail.js";
import type * as http from "../http.js";
import type * as lib_access from "../lib/access.js";
import type * as lib_milestones from "../lib/milestones.js";
import type * as lib_outbox from "../lib/outbox.js";
import type * as people from "../people.js";
import type * as referrals from "../referrals.js";
import type * as setup from "../setup.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  crons: typeof crons;
  emails: typeof emails;
  events: typeof events;
  gmail: typeof gmail;
  http: typeof http;
  "lib/access": typeof lib_access;
  "lib/milestones": typeof lib_milestones;
  "lib/outbox": typeof lib_outbox;
  people: typeof people;
  referrals: typeof referrals;
  setup: typeof setup;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
