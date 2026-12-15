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
import type * as lib_notify from "../lib/notify.js";
import type * as lib_outbox from "../lib/outbox.js";
import type * as lib_ticketRules from "../lib/ticketRules.js";
import type * as notifications from "../notifications.js";
import type * as people from "../people.js";
import type * as referrals from "../referrals.js";
import type * as setup from "../setup.js";
import type * as tickets from "../tickets.js";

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
  "lib/notify": typeof lib_notify;
  "lib/outbox": typeof lib_outbox;
  "lib/ticketRules": typeof lib_ticketRules;
  notifications: typeof notifications;
  people: typeof people;
  referrals: typeof referrals;
  setup: typeof setup;
  tickets: typeof tickets;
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
