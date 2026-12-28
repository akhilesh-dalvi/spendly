/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as accountTypeHelpers from "../accountTypeHelpers.js";
import type * as accountTypeValidators from "../accountTypeValidators.js";
import type * as accountTypes from "../accountTypes.js";
import type * as accounts from "../accounts.js";
import type * as aggregations from "../aggregations.js";
import type * as analytics from "../analytics.js";
import type * as analyticsDeletion from "../analyticsDeletion.js";
import type * as analyticsDelivery from "../analyticsDelivery.js";
import type * as analyticsErasure from "../analyticsErasure.js";
import type * as categories from "../categories.js";
import type * as cli_v1_accountTypes from "../cli/v1/accountTypes.js";
import type * as cli_v1_accounts from "../cli/v1/accounts.js";
import type * as cli_v1_auth from "../cli/v1/auth.js";
import type * as cli_v1_context from "../cli/v1/context.js";
import type * as cli_v1_cycleComparison from "../cli/v1/cycleComparison.js";
import type * as cli_v1_cycles from "../cli/v1/cycles.js";
import type * as cli_v1_errors from "../cli/v1/errors.js";
import type * as cli_v1_expenses from "../cli/v1/expenses.js";
import type * as cli_v1_financialCurrency from "../cli/v1/financialCurrency.js";
import type * as cli_v1_maintenance from "../cli/v1/maintenance.js";
import type * as cli_v1_presenters from "../cli/v1/presenters.js";
import type * as cli_v1_resources from "../cli/v1/resources.js";
import type * as cli_v1_settings from "../cli/v1/settings.js";
import type * as cli_v1_validators from "../cli/v1/validators.js";
import type * as consent from "../consent.js";
import type * as crons from "../crons.js";
import type * as cycles from "../cycles.js";
import type * as domain_accountOperations from "../domain/accountOperations.js";
import type * as domain_actionSource from "../domain/actionSource.js";
import type * as domain_analyticsEvents from "../domain/analyticsEvents.js";
import type * as domain_analyticsPolicy from "../domain/analyticsPolicy.js";
import type * as domain_analyticsQueue from "../domain/analyticsQueue.js";
import type * as domain_cycleOperations from "../domain/cycleOperations.js";
import type * as domain_dates from "../domain/dates.js";
import type * as domain_deletionPolicy from "../domain/deletionPolicy.js";
import type * as domain_expenseOperations from "../domain/expenseOperations.js";
import type * as domain_idempotency from "../domain/idempotency.js";
import type * as domain_revisions from "../domain/revisions.js";
import type * as domain_tagOperations from "../domain/tagOperations.js";
import type * as e2eFixtures from "../e2eFixtures.js";
import type * as expenses from "../expenses.js";
import type * as healthCheck from "../healthCheck.js";
import type * as helpers from "../helpers.js";
import type * as http from "../http.js";
import type * as lib_async from "../lib/async.js";
import type * as onboardingValidators from "../onboardingValidators.js";
import type * as tags from "../tags.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  accountTypeHelpers: typeof accountTypeHelpers;
  accountTypeValidators: typeof accountTypeValidators;
  accountTypes: typeof accountTypes;
  accounts: typeof accounts;
  aggregations: typeof aggregations;
  analytics: typeof analytics;
  analyticsDeletion: typeof analyticsDeletion;
  analyticsDelivery: typeof analyticsDelivery;
  analyticsErasure: typeof analyticsErasure;
  categories: typeof categories;
  "cli/v1/accountTypes": typeof cli_v1_accountTypes;
  "cli/v1/accounts": typeof cli_v1_accounts;
  "cli/v1/auth": typeof cli_v1_auth;
  "cli/v1/context": typeof cli_v1_context;
  "cli/v1/cycleComparison": typeof cli_v1_cycleComparison;
  "cli/v1/cycles": typeof cli_v1_cycles;
  "cli/v1/errors": typeof cli_v1_errors;
  "cli/v1/expenses": typeof cli_v1_expenses;
  "cli/v1/financialCurrency": typeof cli_v1_financialCurrency;
  "cli/v1/maintenance": typeof cli_v1_maintenance;
  "cli/v1/presenters": typeof cli_v1_presenters;
  "cli/v1/resources": typeof cli_v1_resources;
  "cli/v1/settings": typeof cli_v1_settings;
  "cli/v1/validators": typeof cli_v1_validators;
  consent: typeof consent;
  crons: typeof crons;
  cycles: typeof cycles;
  "domain/accountOperations": typeof domain_accountOperations;
  "domain/actionSource": typeof domain_actionSource;
  "domain/analyticsEvents": typeof domain_analyticsEvents;
  "domain/analyticsPolicy": typeof domain_analyticsPolicy;
  "domain/analyticsQueue": typeof domain_analyticsQueue;
  "domain/cycleOperations": typeof domain_cycleOperations;
  "domain/dates": typeof domain_dates;
  "domain/deletionPolicy": typeof domain_deletionPolicy;
  "domain/expenseOperations": typeof domain_expenseOperations;
  "domain/idempotency": typeof domain_idempotency;
  "domain/revisions": typeof domain_revisions;
  "domain/tagOperations": typeof domain_tagOperations;
  e2eFixtures: typeof e2eFixtures;
  expenses: typeof expenses;
  healthCheck: typeof healthCheck;
  helpers: typeof helpers;
  http: typeof http;
  "lib/async": typeof lib_async;
  onboardingValidators: typeof onboardingValidators;
  tags: typeof tags;
  users: typeof users;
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
