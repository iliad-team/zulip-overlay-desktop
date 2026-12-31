#!/usr/bin/env node
// Built from sri-cli/src and the app's code by `node --run build-sri-cli`.
// Do not edit: change the sources and build again.
import crypto$1 from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { Buffer as Buffer$1 } from "node:buffer";
import http from "node:http";
import https from "node:https";
import tls from "node:tls";
// node_modules/zod/v4/core/util.js
function getEnumValues(entries) {
	const numericValues = Object.values(entries).filter((v) => typeof v === "number");
	return Object.entries(entries).filter(([k, _]) => numericValues.indexOf(+k) === -1).map(([_, v]) => v);
}
function joinValues(array, separator = "|") {
	return array.map((val) => stringifyPrimitive(val)).join(separator);
}
function jsonStringifyReplacer(_, value) {
	if (typeof value === "bigint") return value.toString();
	return value;
}
var Cached = class {
	constructor(getter) {
		this._getter = getter;
		this._value = void 0;
	}
	get value() {
		const getter = this._getter;
		if (getter !== void 0) {
			this._value = getter();
			this._getter = void 0;
		}
		return this._value;
	}
};
function cached(getter) {
	return new Cached(getter);
}
function nullish(input) {
	return input === null || input === void 0;
}
function cleanRegex(source) {
	const start = source.startsWith("^") ? 1 : 0;
	const end = source.endsWith("$") ? source.length - 1 : source.length;
	return source.slice(start, end);
}
function floatSafeRemainder(val, step) {
	const ratio = val / step;
	const roundedRatio = Math.round(ratio);
	const tolerance = 4 * Number.EPSILON * Math.max(Math.abs(ratio), 1);
	if (Math.abs(ratio - roundedRatio) < tolerance) return 0;
	return ratio - roundedRatio;
}
function assignProp(target, prop, value) {
	Object.defineProperty(target, prop, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
/**
* Whichever object a def's `shape` currently answers from: the one the caller passed until the first read, the frozen copy after it.
*
* Its keys and descriptors read without invoking anything, which is what lets a discriminated union check its discriminator, and the cycle walk read a shape, without resolving a getter that references the schema being constructed. A def that answers `shape` from an accessor of its own has none.
*/
function rawShape(def) {
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	return desc?.get ? desc.get.raw : desc?.value;
}
function sourceShape(schema) {
	return rawShape(schema._zod.def) ?? schema._zod.def.shape;
}
function deferProp(target, key, getter) {
	Object.defineProperty(target, key, {
		get() {
			const value = getter();
			assignProp(this, key, value);
			return value;
		},
		enumerable: true,
		configurable: true
	});
}
function putProp(target, key, value) {
	if (key in target) assignProp(target, key, value);
	else target[key] = value;
}
/**
* Copies `keys` of `source`'s shape onto `target`, each value passed through `wrap`.
*
* A key the source has resolved is copied through now, so the derived shape states it outright and nothing has to resolve it to learn what it holds. A key the source still defers stays deferred, and reads back through the source's own `shape`, so it resolves once and both shapes get that one schema.
*/
function mirrorShape(target, source, keys, wrap) {
	const raw = sourceShape(source);
	for (const key of keys) {
		const desc = Object.getOwnPropertyDescriptor(raw, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => {
			const value = source._zod.def.shape[key];
			return wrap ? wrap(value, key) : value;
		});
		else putProp(target, key, wrap ? wrap(desc.value, key) : desc.value);
	}
}
function mirrorProps(target, source) {
	for (const key of Reflect.ownKeys(source)) {
		const desc = Object.getOwnPropertyDescriptor(source, key);
		if (!desc.enumerable) continue;
		if (desc.get) deferProp(target, key, () => source[key]);
		else putProp(target, key, desc.value);
	}
}
function mergeDefs(...defs) {
	const mergedDescriptors = {};
	for (const def of defs) {
		const descriptors = Object.getOwnPropertyDescriptors(def);
		Object.assign(mergedDescriptors, descriptors);
	}
	return Object.defineProperties({}, mergedDescriptors);
}
function esc(str) {
	return JSON.stringify(str);
}
function slugify(input) {
	return input.toLowerCase().trim().replace(/[^\w\s-]/g, "").replace(/[\s_-]+/g, "-").replace(/^-+|-+$/g, "");
}
var captureStackTrace = "captureStackTrace" in Error ? Error.captureStackTrace : (..._args) => {};
function isObject(data) {
	return typeof data === "object" && data !== null && !Array.isArray(data);
}
var allowsEval = /* @__PURE__*/ cached(() => {
	if (globalConfig.jitless) return false;
	if (typeof navigator !== "undefined" && navigator?.userAgent?.includes("Cloudflare")) return false;
	try {
		new Function("");
		return true;
	} catch (_) {
		return false;
	}
});
function isPlainObject(o) {
	if (isObject(o) === false) return false;
	const ctor = o.constructor;
	if (ctor === void 0) return true;
	if (typeof ctor !== "function") return true;
	const prot = ctor.prototype;
	if (isObject(prot) === false) return false;
	if (Object.prototype.hasOwnProperty.call(prot, "isPrototypeOf") === false) return false;
	return true;
}
function shallowClone(o) {
	if (isPlainObject(o)) return { ...o };
	if (Array.isArray(o)) return [...o];
	if (o instanceof Map) return new Map(o);
	if (o instanceof Set) return new Set(o);
	return o;
}
var propertyKeyTypes = /* @__PURE__*/ new Set([
	"string",
	"number",
	"symbol"
]);
function escapeRegex(str) {
	return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
function clone(inst, def, params) {
	const cl = new inst._zod.constr(def ?? inst._zod.def);
	if (!def || params?.parent) cl._zod.parent = inst;
	return cl;
}
function normalizeParams(_params) {
	const params = _params;
	if (!params) return {};
	if (typeof params === "string") return { error: () => params };
	if (params?.message !== void 0) {
		if (params?.error !== void 0) throw new Error("Cannot specify both `message` and `error` params");
		params.error = params.message;
	}
	delete params.message;
	if (typeof params.error === "string") return {
		...params,
		error: () => params.error
	};
	return params;
}
function stringifyPrimitive(value) {
	if (typeof value === "bigint") return value.toString() + "n";
	if (typeof value === "string") return `"${value}"`;
	return `${value}`;
}
function optionalKeys(shape) {
	return Object.keys(shape).filter((k) => {
		return shape[k]._zod.optin !== void 0 && shape[k]._zod.optout === "optional";
	});
}
var NUMBER_FORMAT_RANGES = /*@__PURE__*/ (() => ({
	safeint: [Number.MIN_SAFE_INTEGER, Number.MAX_SAFE_INTEGER],
	int32: [-2147483648, 2147483647],
	uint32: [0, 4294967295],
	float32: [-34028234663852886e22, 34028234663852886e22],
	float64: [-Number.MAX_VALUE, Number.MAX_VALUE]
}))();
var BIGINT_FORMAT_RANGES = {
	int64: [/* @__PURE__*/ BigInt("-9223372036854775808"), /* @__PURE__*/ BigInt("9223372036854775807")],
	uint64: [/* @__PURE__*/ BigInt(0), /* @__PURE__*/ BigInt("18446744073709551615")]
};
function pick$1(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".pick() cannot be used on object schemas containing refinements");
	const newShape = {};
	mirrorShape(newShape, schema, maskedKeys(schema, mask));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function maskedKeys(schema, mask) {
	const raw = sourceShape(schema);
	const keys = [];
	for (const key of Reflect.ownKeys(mask)) {
		if (!Object.getOwnPropertyDescriptor(raw, key)?.enumerable) throw new Error(`Unrecognized key: "${String(key)}"`);
		if (mask[key]) keys.push(key);
	}
	return keys;
}
function omit(schema, mask) {
	const currDef = schema._zod.def;
	const checks = currDef.checks;
	if (checks && checks.length > 0) throw new Error(".omit() cannot be used on object schemas containing refinements");
	const omitted = new Set(maskedKeys(schema, mask));
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)).filter((key) => !omitted.has(key)));
	return clone(schema, mergeDefs(currDef, {
		shape: newShape,
		checks: []
	}));
}
function extend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to extend: expected a plain object");
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) {
		const existingShape = sourceShape(schema);
		for (const key of Reflect.ownKeys(shape)) if (Object.getOwnPropertyDescriptor(existingShape, key) !== void 0) throw new Error("Cannot overwrite keys on object schemas containing refinements. Use `.safeExtend()` instead.");
	}
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function extended(schema, shape) {
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)));
	mirrorProps(newShape, shape);
	return newShape;
}
function safeExtend(schema, shape) {
	if (!isPlainObject(shape)) throw new Error("Invalid input to safeExtend: expected a plain object");
	return clone(schema, mergeDefs(schema._zod.def, { shape: extended(schema, shape) }));
}
function merge(a, b) {
	if (!b?._zod?.def) throw new Error("Invalid input to merge: expected an object schema. To merge a plain shape, use `.extend()`.");
	if (a._zod.def.checks?.length) throw new Error(".merge() cannot be used on object schemas containing refinements. Use .safeExtend() instead.");
	const newShape = {};
	mirrorShape(newShape, a, Reflect.ownKeys(sourceShape(a)));
	mirrorShape(newShape, b, Reflect.ownKeys(sourceShape(b)));
	return clone(a, mergeDefs(a._zod.def, {
		shape: newShape,
		get catchall() {
			return b._zod.def.catchall;
		},
		checks: b._zod.def.checks ?? []
	}));
}
function partial(Class, schema, mask, name = "partial") {
	const checks = schema._zod.def.checks;
	if (checks && checks.length > 0) throw new Error(`.${name}() cannot be used on object schemas containing refinements`);
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), Class && ((value, key) => selected && !selected.has(key) ? value : new Class({
		type: "optional",
		innerType: value
	})));
	return clone(schema, mergeDefs(schema._zod.def, {
		shape: newShape,
		checks: []
	}));
}
function required(Class, schema, mask) {
	const selected = mask ? new Set(maskedKeys(schema, mask)) : void 0;
	const newShape = {};
	mirrorShape(newShape, schema, Reflect.ownKeys(sourceShape(schema)), (value, key) => selected && !selected.has(key) ? value : new Class({
		type: "nonoptional",
		innerType: value
	}));
	return clone(schema, mergeDefs(schema._zod.def, { shape: newShape }));
}
function aborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue !== true) return true;
	return false;
}
function explicitlyAborted(x, startIndex = 0) {
	if (x.aborted === true) return true;
	for (let i = startIndex; i < x.issues.length; i++) if (x.issues[i]?.continue === false) return true;
	return false;
}
function prefixIssues(path, issues) {
	return issues.map((iss) => {
		var _a;
		(_a = iss).path ?? (_a.path = []);
		iss.path.unshift(path);
		return iss;
	});
}
function unwrapMessage(message) {
	return typeof message === "string" ? message : message?.message;
}
/** The leading size checks of `defChecks` that set an upper bound, each paired with it. */
function sizeCaps(defChecks) {
	const caps = [];
	for (const ch of defChecks ?? []) {
		const d = ch._zod.def;
		if (!/_(length|size)$|_equals$/.test(d.check)) break;
		const max = d.maximum ?? d.length ?? d.size;
		if (max >= 0) caps.push([max, ch]);
	}
	return caps;
}
function attachSchema(issues, start, inst) {
	var _a;
	for (let i = start; i < issues.length; i++) (_a = issues[i]).schema ?? (_a.schema = inst);
}
function finalizeIssue(iss, ctx, config) {
	var _a;
	const traits = iss.inst?._zod?.traits;
	if (traits?.has("$ZodType")) {
		if (traits.has("$ZodCheck")) (_a = iss).schema ?? (_a.schema = iss.inst);
		else iss.schema = iss.inst;
	}
	const schemaError = iss.schema !== iss.inst ? iss.schema?._zod.def?.error : void 0;
	const message = iss.message ? iss.message : unwrapMessage(iss.inst?._zod.def?.error?.(iss)) ?? unwrapMessage(schemaError?.(iss)) ?? unwrapMessage(ctx?.error?.(iss)) ?? unwrapMessage(config.customError?.(iss)) ?? unwrapMessage(config.localeError?.(iss)) ?? "Invalid input";
	const full = {};
	for (const k of Object.keys(iss)) {
		if (k === "inst" || k === "schema" || k === "continue" || k === "input" || k === "__proto__") continue;
		full[k] = iss[k];
	}
	full.path ?? (full.path = []);
	full.message = message;
	if (ctx?.reportInput) full.input = iss.input;
	return full;
}
var highSurrogate = /[\uD800-\uDBFF]/;
function codePointLength(str) {
	const units = str.length;
	if (!highSurrogate.test(str)) return units;
	let count = units;
	for (let i = 0; i < units - 1; i++) if ((str.charCodeAt(i) & 64512) === 55296 && (str.charCodeAt(i + 1) & 64512) === 56320) {
		count--;
		i++;
	}
	return count;
}
function getLengthableOrigin(input) {
	if (Array.isArray(input)) return "array";
	if (typeof input === "string") return "string";
	return "unknown";
}
function parsedType(data) {
	const t = typeof data;
	switch (t) {
		case "number": return Number.isNaN(data) ? "nan" : "number";
		case "object": {
			if (data === null) return "null";
			if (Array.isArray(data)) return "array";
			const obj = data;
			if (obj && Object.getPrototypeOf(obj) !== Object.prototype && "constructor" in obj && obj.constructor) return obj.constructor.name;
		}
	}
	return t;
}
function issue(...args) {
	const [iss, input, inst] = args;
	if (typeof iss === "string") return {
		message: iss,
		code: "custom",
		input,
		inst
	};
	return { ...iss };
}
/**
* Installs a trait's members on its prototype. Each value builds that member for the instance on first read; the built value shadows the accessor as an own property, so a detached `const { parse } = schema` keeps working.
*
* Call this from a `proto` initializer, which runs once per prototype — never per instance.
*/
function members$1(proto, table) {
	for (const key in table) {
		const desc = Object.getOwnPropertyDescriptor(table, key);
		if (desc.get) Object.defineProperty(proto, key, {
			...desc,
			enumerable: false
		});
		else defineBound(proto, key, desc.value);
	}
}
/** Shadows a prototype member with an own value, so a getter that builds from the instance runs once. */
function own(inst, key, value, enumerable = true) {
	Object.defineProperty(inst, key, {
		configurable: true,
		writable: true,
		enumerable,
		value
	});
	return value;
}
/** Like {@link own}, for a member that was never an own data property and has to stay out of `Object.keys`. */
function hide(inst, key, value) {
	return own(inst, key, value, false);
}
/** Adds members a table derives from the instance: each builds on first read and shadows as own data, and assignment shadows the same way, as when these were own properties. */
/* @__NO_SIDE_EFFECTS__ */
function derived(computes, table) {
	for (const key in computes) {
		const compute = computes[key];
		Object.defineProperty(table, key, {
			configurable: true,
			enumerable: true,
			get() {
				return own(this, key, compute(this));
			},
			set(value) {
				own(this, key, value);
			}
		});
	}
	return table;
}
function defineBound(proto, key, fn) {
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			return this == null ? fn : own(this, key, fn.bind(this));
		},
		set(value) {
			own(this, key, value);
		}
	});
}
/** Returns the prototype to install on, or `undefined` if this group is already installed on it. */
function claim(inst, sentinel) {
	const proto = Object.getPrototypeOf(inst);
	return sentinel in proto ? void 0 : proto;
}
var installing;
var broke = false;
var breaker = {
	configurable: true,
	get() {
		broke = true;
	}
};
/**
* Installs a lazily-derived internal on the `_zod` prototype of `inst`'s
* constructor, computed from the internals object itself and cached there on
* first read. One accessor per constructor rather than one per instance.
*/
function defineLazyInternal(inst, key, compute) {
	const proto = Object.getPrototypeOf(inst._zod);
	if (key in proto && installing !== inst._zod) {
		installing = void 0;
		return;
	}
	installing = inst._zod;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			Object.defineProperty(this, key, breaker);
			const outer = broke;
			broke = false;
			try {
				const value = compute(this);
				if (broke) delete this[key];
				else Object.defineProperty(this, key, {
					configurable: true,
					writable: true,
					value
				});
				broke = broke || outer;
				return value;
			} catch (err) {
				delete this[key];
				broke = broke || outer;
				throw err;
			}
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				value
			});
		}
	});
}
/**
* Installs `key` on `inst`'s prototype, computed by `make` on first read and cached there as an own
* data property. One accessor per constructor rather than one per instance, because an own accessor
* puts every instance after the first into v8 dictionary mode. The key doubles as the sentinel.
*/
function installLazyProp(inst, key, make, enumerable) {
	const proto = claim(inst, key);
	if (!proto) return;
	Object.defineProperty(proto, key, {
		configurable: true,
		get() {
			const desc = {
				configurable: true,
				writable: true,
				enumerable,
				value: void 0
			};
			Object.defineProperty(this, key, desc);
			desc.value = make(this);
			Object.defineProperty(this, key, desc);
			return desc.value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				configurable: true,
				writable: true,
				enumerable,
				value
			});
		}
	});
}
/** Marks the thunk `_catch` synthesises for a constant catch value. `Function.length` cannot tell that thunk from a user callback — rest and defaulted parameters both report arity 0 — and a user callback reads `ctx.error`, whose issues only finalize correctly against the caller's per-parse error map. Provenance can say what arity cannot. A plain string key rather than `Symbol.for`, whose call at module scope no bundler can prove pure — the same shape that anchored `urlCanParse` into every build. */
var CONSTANT_CATCH = "~constantCatch";
/** Wraps a constant catch value in a thunk tagged with {@link CONSTANT_CATCH}. */
function constantCatch(value) {
	const fn = () => value;
	fn[CONSTANT_CATCH] = true;
	return fn;
}
// node_modules/zod/v4/core/core.js
var _a$1;
var _zodDesc = {
	value: void 0,
	enumerable: false
};
var _E = "captureStackTrace" in Error ? Error : null;
function newError(Definition) {
	const E = _E;
	if (E) {
		const saved = E.stackTraceLimit;
		if (typeof saved === "number") {
			try {
				E.stackTraceLimit = 0;
			} catch {
				_E = null;
				return new Definition();
			}
			try {
				return new Definition();
			} finally {
				E.stackTraceLimit = saved;
			}
		}
	}
	return new Definition();
}
/* @__NO_SIDE_EFFECTS__ */
function $constructor(name, initializer, proto, params) {
	const zodProto = {};
	function Internals(def) {
		this.def = def;
		this.constr = _;
		this.traits = /* @__PURE__ */ new Set();
	}
	Internals.prototype = zodProto;
	const protoMembers = proto;
	const initialized = protoMembers && /* @__PURE__ */ new WeakSet();
	function init(inst, def) {
		if (!inst._zod) {
			_zodDesc.value = new Internals(def);
			try {
				Object.defineProperty(inst, "_zod", _zodDesc);
			} finally {
				_zodDesc.value = void 0;
			}
		} else if (inst._zod.traits.has(name)) return;
		inst._zod.traits.add(name);
		initializer(inst, def);
		if (initialized) {
			const own = Object.getPrototypeOf(inst);
			const ctorProto = inst._zod.constr.prototype;
			let up = own;
			while (up && up !== ctorProto) up = Object.getPrototypeOf(up);
			const target = up ?? own;
			if (!initialized.has(target)) {
				initialized.add(target);
				members$1(target, protoMembers);
			}
		}
		const proto = _.prototype;
		for (const k in proto) {
			if (!Object.prototype.hasOwnProperty.call(proto, k)) continue;
			if (!(k in inst)) inst[k] = proto[k].bind(inst);
		}
	}
	const Parent = params?.Parent ?? Object;
	class Definition extends Parent {}
	Object.defineProperty(Definition, "name", { value: name });
	function _(def) {
		const inst = params?.Parent ? newError(Definition) : this;
		init(inst, def);
		const deferred = inst._zod.deferred;
		if (deferred) {
			for (const fn of deferred) fn();
			inst._zod.deferred = void 0;
		}
		const pp = globalThis.__zod_globalConfig?.postProcessor;
		if (pp) pp(inst);
		return inst;
	}
	Object.defineProperty(_, "init", { value: init });
	Object.defineProperty(_, Symbol.hasInstance, { value: (inst) => {
		if (params?.Parent && inst instanceof params.Parent) return true;
		return inst?._zod?.traits?.has(name);
	} });
	Object.defineProperty(_, "name", { value: name });
	return _;
}
var $ZodAsyncError = class extends Error {
	constructor() {
		super(`Encountered Promise during synchronous parse. Use .parseAsync() instead.`);
	}
};
var $ZodEncodeError = class extends Error {
	constructor(name) {
		super(`Encountered unidirectional transform during encode: ${name}`);
		this.name = "ZodEncodeError";
	}
};
(_a$1 = globalThis).__zod_globalConfig ?? (_a$1.__zod_globalConfig = {});
var globalConfig = globalThis.__zod_globalConfig;
function config(newConfig) {
	if (newConfig) Object.assign(globalConfig, newConfig);
	return globalConfig;
}
// node_modules/zod/v4/core/errors.js
function _getMessage() {
	const internals = this._zod;
	internals.message ?? (internals.message = JSON.stringify(internals.def, jsonStringifyReplacer, 2));
	return internals.message;
}
function _setMessage(value) {
	this._zod.message = value;
}
var _messageDesc = {
	get: _getMessage,
	set: _setMessage,
	enumerable: true,
	configurable: true
};
var _issuesDesc = {
	value: void 0,
	enumerable: false
};
var _installedToString = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
var initializer$1 = (inst, def) => {
	inst.name = "$ZodError";
	_issuesDesc.value = def;
	Object.defineProperty(inst, "issues", _issuesDesc);
	_issuesDesc.value = void 0;
	Object.defineProperty(inst, "message", _messageDesc);
	const proto = Object.getPrototypeOf(inst);
	if (!_installedToString.has(proto)) {
		_installedToString.add(proto);
		Object.defineProperty(proto, "toString", {
			configurable: true,
			enumerable: false,
			get() {
				const value = () => this.message;
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
				return value;
			},
			set(value) {
				Object.defineProperty(this, "toString", {
					value,
					configurable: true,
					writable: true
				});
			}
		});
	}
};
var $ZodError = /* @__PURE__ */ $constructor("$ZodError", initializer$1);
/** Get-or-create `obj[key]` as an own data property. A path segment naming an inherited member
* ("toString", "constructor") would otherwise read through to the prototype, and assigning
* "__proto__" would hit the setter instead of creating a key. */
function node(obj, key, make) {
	if (!Object.prototype.hasOwnProperty.call(obj, key)) {
		if (key === "__proto__") Object.defineProperty(obj, key, {
			value: make(),
			writable: true,
			enumerable: true,
			configurable: true
		});
		else obj[key] = make();
	}
	return obj[key];
}
function flattenError(error, mapper = (issue) => issue.message) {
	const fieldErrors = {};
	const formErrors = [];
	for (const sub of error.issues) if (sub.path.length > 0) node(fieldErrors, sub.path[0], () => []).push(mapper(sub));
	else formErrors.push(mapper(sub));
	return {
		formErrors,
		fieldErrors
	};
}
function formatError(error, mapper = (issue) => issue.message) {
	const fieldErrors = { _errors: [] };
	const processError = (error, path = []) => {
		for (const issue of error.issues) if (issue.code === "invalid_union" && issue.errors.length) issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
		else if (issue.code === "invalid_key") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else if (issue.code === "invalid_element") processError({ issues: issue.issues }, [...path, ...issue.path]);
		else {
			const fullpath = [...path, ...issue.path];
			if (fullpath.length === 0) fieldErrors._errors.push(mapper(issue));
			else {
				let curr = fieldErrors;
				let i = 0;
				while (i < fullpath.length) {
					const el = fullpath[i];
					const terminal = i === fullpath.length - 1;
					if (el === "_errors") {
						if (terminal) curr._errors.push(mapper(issue));
						i++;
						continue;
					}
					if (!Object.prototype.hasOwnProperty.call(curr, el)) Object.defineProperty(curr, el, {
						value: { _errors: [] },
						enumerable: true,
						writable: true,
						configurable: true
					});
					const node = curr[el];
					if (terminal) node._errors.push(mapper(issue));
					curr = node;
					i++;
				}
			}
		}
	};
	processError(error);
	return fieldErrors;
}
// node_modules/zod/v4/core/parse.js
function finalizeParams(callee, params) {
	return {
		callee: params?.callee ?? callee,
		Err: params?.Err
	};
}
var _parse = (_Err) => {
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: false
		} : { async: false };
		const result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) throw new $ZodAsyncError();
		if (result.issues.length) {
			const e = new ((_params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, _params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _parseAsync = (_Err) => {
	const fn = async (schema, value, _ctx, params) => {
		const ctx = _ctx ? {
			..._ctx,
			async: true
		} : { async: true };
		let result = schema._zod.run({
			value,
			issues: []
		}, ctx);
		if (result instanceof Promise) result = await result;
		if (result.issues.length) {
			const e = new ((params?.Err) ?? _Err)(result.issues.map((iss) => finalizeIssue(iss, ctx, config())));
			captureStackTrace(e, params?.callee ?? fn);
			throw e;
		}
		return result.value;
	};
	return fn;
};
var _safeParse = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: false
	} : { async: false };
	const result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
function failure(Err, issues, ctx) {
	let error;
	return {
		success: false,
		get error() {
			if (!error) {
				error = new Err(issues.map((iss) => finalizeIssue(iss, ctx, config())));
				issues = void 0;
				ctx = void 0;
			}
			return error;
		},
		set error(e) {
			error = e;
			issues = void 0;
			ctx = void 0;
		}
	};
}
var _safeParseAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true
	} : { async: true };
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length ? failure(_Err, result.issues, ctx) : {
		success: true,
		data: result.value
	};
};
var COMPILE_INVALID = /* @__PURE__ */ Symbol.for("zod.compile.invalid");
var COMPILE_FALLBACK = /* @__PURE__ */ Symbol.for("zod.compile.fallback");
var validate = ((schema, value, _ctx) => {
	const validator = schema._zod.bag.validator;
	if (validator !== void 0) {
		if (validator(value) !== COMPILE_INVALID) return true;
		if (validator.definite === true && _ctx === void 0) return false;
	}
	return validateFallback(schema, value, _ctx);
});
function validateFallback(schema, value, _ctx) {
	const ctx = _ctx ? {
		..._ctx,
		async: false,
		abortEarly: true
	} : {
		async: false,
		abortEarly: true
	};
	const fallbackRun = schema._zod.bag.fallbackRun;
	let result;
	if (fallbackRun) {
		ctx[COMPILE_FALLBACK] = true;
		result = fallbackRun({
			value,
			issues: []
		}, ctx);
	} else result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) throw new $ZodAsyncError();
	return result.issues.length === 0;
}
var validateAsync$1 = async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		async: true,
		abortEarly: true
	} : {
		async: true,
		abortEarly: true
	};
	let result = schema._zod.run({
		value,
		issues: []
	}, ctx);
	if (result instanceof Promise) result = await result;
	return result.issues.length === 0;
};
var _encode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return parse(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decode = (_Err) => {
	const parse = _parse(_Err);
	const fn = (schema, value, _ctx, _params) => {
		return parse(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _encodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		const ctx = _ctx ? {
			..._ctx,
			direction: "backward"
		} : { direction: "backward" };
		return await parseAsync(schema, value, ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _decodeAsync = (_Err) => {
	const parseAsync = _parseAsync(_Err);
	const fn = async (schema, value, _ctx, _params) => {
		return await parseAsync(schema, value, _ctx, finalizeParams(fn, _params));
	};
	return fn;
};
var _safeEncode = (_Err) => (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParse(_Err)(schema, value, ctx);
};
var _safeDecode = (_Err) => (schema, value, _ctx) => {
	return _safeParse(_Err)(schema, value, _ctx);
};
var _safeEncodeAsync = (_Err) => async (schema, value, _ctx) => {
	const ctx = _ctx ? {
		..._ctx,
		direction: "backward"
	} : { direction: "backward" };
	return _safeParseAsync(_Err)(schema, value, ctx);
};
var _safeDecodeAsync = (_Err) => async (schema, value, _ctx) => {
	return _safeParseAsync(_Err)(schema, value, _ctx);
};
// node_modules/zod/v4/core/regexes.js
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var cuid = /^[cC][0-9a-z]{6,}$/;
var cuid2 = /^[0-9a-z]+$/;
var ulid = /^[0-7][0-9A-HJKMNP-TV-Za-hjkmnp-tv-z]{25}$/;
var xid = /^[0-9a-vA-V]{20}$/;
var ksuid = /^[A-Za-z0-9]{27}$/;
var nanoid = /^[a-zA-Z0-9_-]{21}$/;
function nanoidOfLength(length) {
	return new RegExp(`^[a-zA-Z0-9_-]{${length}}$`);
}
/** ISO 8601-1 duration regex. Does not support the 8601-2 extensions like negative durations or fractional/negative components. */
var duration = /^P(?:(\d+W)|(?!.*W)(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(?=\d)(\d+H)?(\d+M)?(\d+([.,]\d+)?S)?)?)$/;
/** A regex for any UUID-like identifier: 8-4-4-4-12 hex pattern */
var guid = /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})$/;
/** Returns a regex for validating an RFC 9562/4122 UUID.
*
* @param version Optionally specify a version 1-8. If no version is specified, all versions are supported. */
var uuid$2 = (version) => {
	if (!version) return /^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-8][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/;
	return new RegExp(`^([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-${version}[0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12})$`);
};
/** Practical email validation */
var email$1 = /^(?:[A-Za-z0-9_'+\-]+\.)*[A-Za-z0-9_'+\-]*[A-Za-z0-9_+-]@(?:[A-Za-z0-9][A-Za-z0-9\-]*\.)+[A-Za-z]{2,}$/;
var _emoji$1 = `^(?=[\\s\\S]*[\\p{Extended_Pictographic}\\p{Regional_Indicator}\\u20E3])[\\p{Extended_Pictographic}\\p{Emoji_Component}]+$`;
function emoji() {
	return new RegExp(_emoji$1, "u");
}
var ipv4 = /^(?:(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(?:25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])$/;
var ipv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))$/;
var cidrv4 = /^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9][0-9]|[0-9])\/([0-9]|[1-2][0-9]|3[0-2])$/;
var cidrv6 = /^(([0-9a-fA-F]{1,4}:){7}[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,7}:|([0-9a-fA-F]{1,4}:){1,6}:[0-9a-fA-F]{1,4}|([0-9a-fA-F]{1,4}:){1,5}(:[0-9a-fA-F]{1,4}){1,2}|([0-9a-fA-F]{1,4}:){1,4}(:[0-9a-fA-F]{1,4}){1,3}|([0-9a-fA-F]{1,4}:){1,3}(:[0-9a-fA-F]{1,4}){1,4}|([0-9a-fA-F]{1,4}:){1,2}(:[0-9a-fA-F]{1,4}){1,5}|[0-9a-fA-F]{1,4}:((:[0-9a-fA-F]{1,4}){1,6})|:((:[0-9a-fA-F]{1,4}){1,7}|:))\/(12[0-8]|1[01][0-9]|[1-9]?[0-9])$/;
var base64 = /^$|^(?:[0-9a-zA-Z+/]{4})*(?:(?:[0-9a-zA-Z+/]{2}==)|(?:[0-9a-zA-Z+/]{3}=))?$/;
var base64url = /^(?:[A-Za-z0-9_-]{4})*(?:[A-Za-z0-9_-]{2,3})?$/;
var httpProtocol = /^https?$/;
var e164 = /^\+[1-9]\d{6,14}$/;
var dateSource = `(?:(?:\\d\\d[2468][048]|\\d\\d[13579][26]|\\d\\d0[48]|[02468][048]00|[13579][26]00)-02-29|\\d{4}-(?:(?:0[13578]|1[02])-(?:0[1-9]|[12]\\d|3[01])|(?:0[469]|11)-(?:0[1-9]|[12]\\d|30)|(?:02)-(?:0[1-9]|1\\d|2[0-8])))`;
/** Anchors a pattern source. The interpolation lives here rather than at the call site because
* esbuild will not drop a `@__PURE__` call whose own argument interpolates a variable, but it
* will drop `anchor(dateSource)`. Keeping it inline pinned `date` into every bundle. */
function anchor(source) {
	return new RegExp(`^${source}$`);
}
var date = /*@__PURE__*/ anchor(dateSource);
function timeSource(args) {
	const hhmm = `(?:[01]\\d|2[0-3]):[0-5]\\d`;
	return typeof args.precision === "number" ? args.precision === -1 ? `${hhmm}` : args.precision === 0 ? `${hhmm}:[0-5]\\d` : `${hhmm}:[0-5]\\d\\.\\d{${args.precision}}` : args.seconds ? `${hhmm}:[0-5]\\d(?:\\.\\d+)?` : `${hhmm}(?::[0-5]\\d(?:\\.\\d+)?)?`;
}
function time(args) {
	return new RegExp(`^${timeSource(args)}$`);
}
function datetime(args) {
	const opts = ["Z"];
	if (args.offset) opts.push(`([+-](?:[01]\\d|2[0-3]):[0-5]\\d)`);
	const qualified = `${timeSource({
		precision: args.precision,
		seconds: true
	})}(?:${opts.join("|")})`;
	const timeRegex = args.local ? `${qualified}|${timeSource({ precision: args.precision })}` : qualified;
	return new RegExp(`^${dateSource}T(?:${timeRegex})$`);
}
var anyString = /^[\s\S]{0,}$/;
var integer = /^-?\d+$/;
var number$1 = /^-?\d+(?:\.\d+)?$/;
var boolean$1 = /^(?:true|false)$/i;
var lowercase = /^[^A-Z]*$/;
var uppercase = /^[^a-z]*$/;
// node_modules/zod/v4/core/checks.js
var $ZodCheck = /*@__PURE__*/ $constructor("$ZodCheck", (inst, def) => {
	var _a;
	inst._zod ?? (inst._zod = {});
	inst._zod.def = def;
	(_a = inst._zod).onattach ?? (_a.onattach = []);
});
/** Default `when` for length-based checks: run only on non-nullish values with a `length`. */
var _whenHasLength = (payload) => {
	const val = payload.value;
	return !nullish(val) && val.length !== void 0;
};
var numericOriginMap = {
	number: "number",
	bigint: "bigint",
	object: "date"
};
var $ZodCheckLessThan = /*@__PURE__*/ $constructor("$ZodCheckLessThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value <= def.value : payload.value < def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_big",
			maximum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckGreaterThan = /*@__PURE__*/ $constructor("$ZodCheckGreaterThan", (inst, def) => {
	$ZodCheck.init(inst, def);
	const origin = numericOriginMap[typeof def.value];
	inst._zod.check = (payload) => {
		if (def.inclusive ? payload.value >= def.value : payload.value > def.value) return;
		payload.issues.push({
			origin: numericOriginMap[typeof payload.value] ?? origin,
			code: "too_small",
			minimum: typeof def.value === "object" ? def.value.getTime() : def.value,
			input: payload.value,
			inclusive: def.inclusive,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMultipleOf = /*@__PURE__*/ $constructor("$ZodCheckMultipleOf", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		if (typeof payload.value !== typeof def.value) throw new Error("Cannot mix number and bigint in multiple_of check.");
		if (typeof payload.value === "bigint" ? def.value !== BigInt(0) && payload.value % def.value === BigInt(0) : floatSafeRemainder(payload.value, def.value) === 0) return;
		payload.issues.push({
			origin: typeof payload.value,
			code: "not_multiple_of",
			divisor: def.value,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckNumberFormat = /*@__PURE__*/ $constructor("$ZodCheckNumberFormat", (inst, def) => {
	$ZodCheck.init(inst, def);
	def.format = def.format || "float64";
	const isInt = def.format?.includes("int");
	const origin = isInt ? "int" : "number";
	const [minimum, maximum] = NUMBER_FORMAT_RANGES[def.format];
	inst._zod.check = (payload) => {
		const input = payload.value;
		if (isInt) {
			if (!Number.isInteger(input)) {
				payload.issues.push({
					expected: origin,
					format: def.format,
					code: "invalid_type",
					continue: false,
					input,
					inst
				});
				return;
			}
			if (!Number.isSafeInteger(input)) {
				if (input > 0) payload.issues.push({
					input,
					code: "too_big",
					maximum: Number.MAX_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				else payload.issues.push({
					input,
					code: "too_small",
					minimum: Number.MIN_SAFE_INTEGER,
					note: "Integers must be within the safe integer range.",
					inst,
					origin,
					inclusive: true,
					continue: !def.abort
				});
				return;
			}
		}
		if (input < minimum) payload.issues.push({
			origin: "number",
			input,
			code: "too_small",
			minimum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
		if (input > maximum) payload.issues.push({
			origin: "number",
			input,
			code: "too_big",
			maximum,
			inclusive: true,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMaxLength = /*@__PURE__*/ $constructor("$ZodCheckMaxLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units > def.maximum ? codePointLength(input) : units) <= def.maximum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_big",
			maximum: def.maximum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckMinLength = /*@__PURE__*/ $constructor("$ZodCheckMinLength", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		if ((typeof input === "string" && units >= def.minimum && units < def.minimum * 2 ? codePointLength(input) : units) >= def.minimum) return;
		const origin = getLengthableOrigin(input);
		payload.issues.push({
			origin,
			code: "too_small",
			minimum: def.minimum,
			inclusive: true,
			input,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLengthEquals = /*@__PURE__*/ $constructor("$ZodCheckLengthEquals", (inst, def) => {
	var _a;
	$ZodCheck.init(inst, def);
	(_a = inst._zod.def).when ?? (_a.when = _whenHasLength);
	inst._zod.check = (payload) => {
		const input = payload.value;
		const units = input.length;
		const length = typeof input === "string" && units >= def.length && units <= def.length * 2 ? codePointLength(input) : units;
		if (length === def.length) return;
		const origin = getLengthableOrigin(input);
		const tooBig = length > def.length;
		payload.issues.push({
			origin,
			...tooBig ? {
				code: "too_big",
				maximum: def.length
			} : {
				code: "too_small",
				minimum: def.length
			},
			inclusive: true,
			exact: true,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStringFormat = /*@__PURE__*/ $constructor("$ZodCheckStringFormat", (inst, def) => {
	var _a, _b;
	$ZodCheck.init(inst, def);
	if (def.pattern) (_a = inst._zod).check ?? (_a.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: def.format,
			input: payload.value,
			...def.pattern ? { pattern: def.pattern.toString() } : {},
			inst,
			continue: !def.abort
		});
	});
	else (_b = inst._zod).check ?? (_b.check = () => {});
});
var $ZodCheckRegex = /*@__PURE__*/ $constructor("$ZodCheckRegex", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		def.pattern.lastIndex = 0;
		if (def.pattern.test(payload.value)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "regex",
			input: payload.value,
			pattern: def.pattern.toString(),
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckLowerCase = /*@__PURE__*/ $constructor("$ZodCheckLowerCase", (inst, def) => {
	def.pattern ?? (def.pattern = lowercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckUpperCase = /*@__PURE__*/ $constructor("$ZodCheckUpperCase", (inst, def) => {
	def.pattern ?? (def.pattern = uppercase);
	$ZodCheckStringFormat.init(inst, def);
});
var $ZodCheckIncludes = /*@__PURE__*/ $constructor("$ZodCheckIncludes", (inst, def) => {
	$ZodCheck.init(inst, def);
	const escapedRegex = escapeRegex(def.includes);
	def.pattern = new RegExp(typeof def.position === "number" ? `^.{${def.position},}${escapedRegex}` : escapedRegex);
	inst._zod.check = (payload) => {
		if (payload.value.includes(def.includes, def.position)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "includes",
			includes: def.includes,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckStartsWith = /*@__PURE__*/ $constructor("$ZodCheckStartsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`^${escapeRegex(def.prefix)}.*`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.startsWith(def.prefix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "starts_with",
			prefix: def.prefix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckEndsWith = /*@__PURE__*/ $constructor("$ZodCheckEndsWith", (inst, def) => {
	$ZodCheck.init(inst, def);
	const pattern = new RegExp(`.*${escapeRegex(def.suffix)}$`);
	def.pattern ?? (def.pattern = pattern);
	inst._zod.check = (payload) => {
		if (payload.value.endsWith(def.suffix)) return;
		payload.issues.push({
			origin: "string",
			code: "invalid_format",
			format: "ends_with",
			suffix: def.suffix,
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCheckOverwrite = /*@__PURE__*/ $constructor("$ZodCheckOverwrite", (inst, def) => {
	$ZodCheck.init(inst, def);
	inst._zod.check = (payload) => {
		payload.value = def.tx(payload.value);
	};
});
// node_modules/zod/v4/core/doc.js
var Doc = class {
	constructor(args = [], closed = {}) {
		this.content = [];
		this.indent = 0;
		this.args = args;
		this.closed = closed;
	}
	indented(fn) {
		this.indent += 1;
		try {
			fn(this);
		} finally {
			this.indent -= 1;
		}
	}
	write(arg) {
		if (typeof arg === "function") {
			arg(this, { execution: "sync" });
			arg(this, { execution: "async" });
			return;
		}
		const lines = arg.split("\n").filter((x) => x);
		const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
		const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
		for (const line of dedented) this.content.push(line);
	}
	compile() {
		const F = Function;
		const content = this?.content ?? [``];
		return new F(...Object.keys(this.closed), `return function (${this.args.join(", ")}) {\n${content.join("\n")}\n};`)(...Object.values(this.closed));
	}
};
// node_modules/zod/v4/core/versions.js
var version = {
	major: 4,
	minor: 6,
	patch: 7
};
// node_modules/zod/v4/core/schemas.js
var $ZodType = /*@__PURE__*/ $constructor("$ZodType", (inst, def) => {
	var _a;
	inst ?? (inst = {});
	inst._zod.def = def;
	inst._zod.bag = inst._zod.bag || {};
	inst._zod.version = version;
	const defChecks = inst._zod.def.checks;
	const checks = inst._zod.traits.has("$ZodCheck") ? [inst, ...defChecks ?? []] : defChecks?.length ? [...defChecks] : [];
	for (const ch of checks) for (const fn of ch._zod.onattach) fn(inst);
	if (checks.length === 0) {
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred?.push(() => {
			inst._zod.run = inst._zod.parse;
		});
	} else {
		const runChecks = (payload, checks, ctx) => {
			if (payload.memo) return payload;
			let isAborted = aborted(payload);
			let asyncResult;
			for (const ch of checks) {
				if (ch._zod.def.when) {
					if (explicitlyAborted(payload)) continue;
					if (!ch._zod.def.when(payload)) continue;
				} else if (isAborted) continue;
				const currLen = payload.issues.length;
				const _ = ch._zod.check(payload);
				if (_ instanceof Promise && ctx?.async === false) throw new $ZodAsyncError();
				if (asyncResult || _ instanceof Promise) asyncResult = (asyncResult ?? Promise.resolve()).then(async () => {
					await _;
					if (payload.issues.length === currLen) return;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				});
				else {
					if (payload.issues.length === currLen) continue;
					attachSchema(payload.issues, currLen, inst);
					if (!isAborted) isAborted = aborted(payload, currLen);
				}
			}
			if (asyncResult) return asyncResult.then(() => {
				return payload;
			});
			return payload;
		};
		const handleCanaryResult = (canary, payload, ctx) => {
			if (aborted(canary)) {
				canary.aborted = true;
				return canary;
			}
			const checkResult = runChecks(payload, checks, ctx);
			if (checkResult instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return checkResult.then((checkResult) => inst._zod.parse(checkResult, ctx));
			}
			return inst._zod.parse(checkResult, ctx);
		};
		inst._zod.run = (payload, ctx) => {
			if (ctx.skipChecks) return inst._zod.parse(payload, ctx);
			if (ctx.direction === "backward") {
				const canary = inst._zod.parse({
					value: payload.value,
					issues: []
				}, {
					...ctx,
					skipChecks: true
				});
				if (canary instanceof Promise) return canary.then((canary) => {
					return handleCanaryResult(canary, payload, ctx);
				});
				return handleCanaryResult(canary, payload, ctx);
			}
			const result = inst._zod.parse(payload, ctx);
			if (result instanceof Promise) {
				if (ctx.async === false) throw new $ZodAsyncError();
				return result.then((result) => runChecks(result, checks, ctx));
			}
			return runChecks(result, checks, ctx);
		};
	}
}, {
	get "~standard"() {
		return hide(this, "~standard", standardProps(this));
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	}
});
/** The Standard Schema surface for `inst`. Shared so wrappers can extend it without forcing it. */
var toStandardResult = (r, ctx) => r.issues.length ? { issues: r.issues.map((iss) => finalizeIssue(iss, ctx, config())) } : { value: r.value };
async function validateAsync(inst, value) {
	const ctx = { async: true };
	return toStandardResult(await inst._zod.run({
		value,
		issues: []
	}, ctx), ctx);
}
function standardProps(inst) {
	return {
		validate: (value) => {
			const ctx = { async: false };
			try {
				const r = inst._zod.run({
					value,
					issues: []
				}, ctx);
				if (!(r instanceof Promise)) return toStandardResult(r, ctx);
			} catch (_) {}
			return validateAsync(inst, value);
		},
		vendor: "zod",
		version: 1
	};
}
var $ZodString = /*@__PURE__*/ $constructor("$ZodString", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = def.pattern ?? anyString;
	inst._zod.parse = (payload, _) => {
		if (def.coerce) try {
			payload.value = String(payload.value);
		} catch (_) {}
		if (typeof payload.value === "string") return payload;
		payload.issues.push({
			expected: "string",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
var $ZodStringFormat = /*@__PURE__*/ $constructor("$ZodStringFormat", (inst, def) => {
	$ZodCheckStringFormat.init(inst, def);
	$ZodString.init(inst, def);
});
var $ZodGUID = /*@__PURE__*/ $constructor("$ZodGUID", (inst, def) => {
	def.pattern ?? (def.pattern = guid);
	$ZodStringFormat.init(inst, def);
});
var $ZodUUID = /*@__PURE__*/ $constructor("$ZodUUID", (inst, def) => {
	if (def.version) {
		const v = {
			v1: 1,
			v2: 2,
			v3: 3,
			v4: 4,
			v5: 5,
			v6: 6,
			v7: 7,
			v8: 8
		}[def.version];
		if (v === void 0) throw new Error(`Invalid UUID version: "${def.version}"`);
		def.pattern ?? (def.pattern = uuid$2(v));
	} else def.pattern ?? (def.pattern = uuid$2());
	$ZodStringFormat.init(inst, def);
});
var $ZodEmail = /*@__PURE__*/ $constructor("$ZodEmail", (inst, def) => {
	def.pattern ?? (def.pattern = email$1);
	$ZodStringFormat.init(inst, def);
});
function canParseURL(input) {
	try {
		if (typeof URL !== "undefined" && typeof URL.canParse === "function") return URL.canParse(input);
		new URL(input);
		return true;
	} catch {
		return false;
	}
}
function validateURL(trimmed, def) {
	if (!("normalize" in def) && !("hostname" in def) && !("protocol" in def)) return canParseURL(trimmed) || 2;
	return parseURLObject(trimmed, def);
}
/** Parses a URL while preserving the non-normalizing HTTP guard. */
function parseURLObject(trimmed, def) {
	if (!def.normalize && def.protocol?.source === httpProtocol.source && !/^https?:\/\//i.test(trimmed)) return 1;
	try {
		if (typeof URL !== "undefined") {
			const URLStatic = URL;
			if (typeof URLStatic.parse === "function") return URLStatic.parse(trimmed) ?? 2;
		}
		return new URL(trimmed);
	} catch {
		return 2;
	}
}
var asciiTabOrNewline = /[\t\n\r]/g;
/** The URL parser deletes every ASCII tab, LF and CR from its input before it parses, so `new URL("https://exa\nmple.com")` reports on `example.com`. Applying the same deletion to the returned value closes the half of that divergence which can move the host; the parser's other rewrite, stripping C0 controls at the edges, cannot. */
function stripTabAndNewline(value) {
	return value.replace(asciiTabOrNewline, "");
}
function urlHostnameOk(url, hostname) {
	hostname.lastIndex = 0;
	return hostname.test(url.hostname);
}
function urlProtocolOk(url, protocol) {
	protocol.lastIndex = 0;
	return protocol.test(url.protocol.endsWith(":") ? url.protocol.slice(0, -1) : url.protocol);
}
var $ZodURL = /*@__PURE__*/ $constructor("$ZodURL", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		try {
			const trimmed = payload.value.trim();
			const url = validateURL(trimmed, def);
			if (url === 1) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					note: "Invalid URL format",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === 2) {
				payload.issues.push({
					code: "invalid_format",
					format: "url",
					input: payload.value,
					inst,
					continue: !def.abort
				});
				return;
			}
			if (url === true) {
				payload.value = stripTabAndNewline(trimmed);
				return;
			}
			if (def.hostname && !urlHostnameOk(url, def.hostname)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid hostname",
				pattern: def.hostname.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			if (def.protocol && !urlProtocolOk(url, def.protocol)) payload.issues.push({
				code: "invalid_format",
				format: "url",
				note: "Invalid protocol",
				pattern: def.protocol.source,
				input: payload.value,
				inst,
				continue: !def.abort
			});
			payload.value = def.normalize ? url.href : stripTabAndNewline(trimmed);
			return;
		} catch (_) {
			payload.issues.push({
				code: "invalid_format",
				format: "url",
				input: payload.value,
				inst,
				continue: !def.abort
			});
		}
	};
});
var $ZodEmoji = /*@__PURE__*/ $constructor("$ZodEmoji", (inst, def) => {
	def.pattern ?? (def.pattern = emoji());
	$ZodStringFormat.init(inst, def);
});
var $ZodNanoID = /*@__PURE__*/ $constructor("$ZodNanoID", (inst, def) => {
	if (def.length !== void 0 && (!Number.isInteger(def.length) || def.length < 1)) throw new Error(`Invalid nanoid length: ${def.length}`);
	def.pattern ?? (def.pattern = def.length === void 0 ? nanoid : nanoidOfLength(def.length));
	$ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link $ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var $ZodCUID = /*@__PURE__*/ $constructor("$ZodCUID", (inst, def) => {
	def.pattern ?? (def.pattern = cuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodCUID2 = /*@__PURE__*/ $constructor("$ZodCUID2", (inst, def) => {
	def.pattern ?? (def.pattern = cuid2);
	$ZodStringFormat.init(inst, def);
});
var $ZodULID = /*@__PURE__*/ $constructor("$ZodULID", (inst, def) => {
	def.pattern ?? (def.pattern = ulid);
	$ZodStringFormat.init(inst, def);
});
var $ZodXID = /*@__PURE__*/ $constructor("$ZodXID", (inst, def) => {
	def.pattern ?? (def.pattern = xid);
	$ZodStringFormat.init(inst, def);
});
var $ZodKSUID = /*@__PURE__*/ $constructor("$ZodKSUID", (inst, def) => {
	def.pattern ?? (def.pattern = ksuid);
	$ZodStringFormat.init(inst, def);
});
var $ZodISODateTime = /*@__PURE__*/ $constructor("$ZodISODateTime", (inst, def) => {
	def.pattern ?? (def.pattern = datetime(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODate = /*@__PURE__*/ $constructor("$ZodISODate", (inst, def) => {
	def.pattern ?? (def.pattern = date);
	$ZodStringFormat.init(inst, def);
});
var $ZodISOTime = /*@__PURE__*/ $constructor("$ZodISOTime", (inst, def) => {
	def.pattern ?? (def.pattern = time(def));
	$ZodStringFormat.init(inst, def);
});
var $ZodISODuration = /*@__PURE__*/ $constructor("$ZodISODuration", (inst, def) => {
	def.pattern ?? (def.pattern = duration);
	$ZodStringFormat.init(inst, def);
});
var $ZodIPv4 = /*@__PURE__*/ $constructor("$ZodIPv4", (inst, def) => {
	def.pattern ?? (def.pattern = ipv4);
	$ZodStringFormat.init(inst, def);
});
/** An IPv6 address is written with hex digits, colons and dots, and nothing else. The guard is what makes the check below an IPv6 check: `new URL("http://[...]")` parses an authority, not an address, so `@` and `\` re-delimit it and `"::@1\\"` validates against the host `0.0.0.1`. The URL parser also deletes ASCII tab, LF and CR rather than failing, which is how `"::1\n"` validated as `::1`. */
var ipv6Alphabet = /^[0-9a-fA-F:.]+$/;
function isValidIPv6(value) {
	if (!ipv6Alphabet.test(value)) return false;
	return canParseURL(`http://[${value}]`);
}
var $ZodIPv6 = /*@__PURE__*/ $constructor("$ZodIPv6", (inst, def) => {
	def.pattern ?? (def.pattern = ipv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidIPv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "ipv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodCIDRv4 = /*@__PURE__*/ $constructor("$ZodCIDRv4", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv4);
	$ZodStringFormat.init(inst, def);
});
function isValidCIDRv6(value) {
	const parts = value.split("/");
	if (parts.length !== 2) return false;
	const [address, prefix] = parts;
	if (!prefix) return false;
	const prefixNum = Number(prefix);
	if (`${prefixNum}` !== prefix) return false;
	if (prefixNum < 0 || prefixNum > 128) return false;
	return isValidIPv6(address);
}
var $ZodCIDRv6 = /*@__PURE__*/ $constructor("$ZodCIDRv6", (inst, def) => {
	def.pattern ?? (def.pattern = cidrv6);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (!isValidCIDRv6(payload.value)) payload.issues.push({
			code: "invalid_format",
			format: "cidrv6",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
function isValidBase64(data) {
	if (data === "") return true;
	if (/\s/.test(data)) return false;
	if (data.length % 4 !== 0) return false;
	try {
		atob(data);
		return true;
	} catch {
		return false;
	}
}
var base64Charset = /^[0-9a-zA-Z+/]*={0,2}$/;
var $ZodBase64 = /*@__PURE__*/ $constructor("$ZodBase64", (inst, def) => {
	def.pattern ?? (def.pattern = base64Charset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var base64urlCharset = /^[A-Za-z0-9_-]*$/;
function isValidBase64URL(data) {
	if (!base64urlCharset.test(data)) return false;
	const base64 = data.replace(/[-_]/g, (c) => c === "-" ? "+" : "/");
	return isValidBase64(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
}
var $ZodBase64URL = /*@__PURE__*/ $constructor("$ZodBase64URL", (inst, def) => {
	def.pattern ?? (def.pattern = base64urlCharset);
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidBase64URL(payload.value)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "base64url",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodE164 = /*@__PURE__*/ $constructor("$ZodE164", (inst, def) => {
	def.pattern ?? (def.pattern = e164);
	$ZodStringFormat.init(inst, def);
});
function isValidJWT(token, algorithm = null) {
	try {
		const tokensParts = token.split(".");
		if (tokensParts.length !== 3) return false;
		const [header] = tokensParts;
		if (!header) return false;
		const parsedHeader = JSON.parse(atob(header));
		if ("typ" in parsedHeader && parsedHeader?.typ !== "JWT") return false;
		if (!parsedHeader.alg) return false;
		if (algorithm && (!("alg" in parsedHeader) || parsedHeader.alg !== algorithm)) return false;
		return true;
	} catch {
		return false;
	}
}
var $ZodJWT = /*@__PURE__*/ $constructor("$ZodJWT", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	inst._zod.check = (payload) => {
		if (isValidJWT(payload.value, def.alg)) return;
		payload.issues.push({
			code: "invalid_format",
			format: "jwt",
			input: payload.value,
			inst,
			continue: !def.abort
		});
	};
});
var $ZodNumber = /*@__PURE__*/ $constructor("$ZodNumber", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = number$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Number(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "number" && !Number.isNaN(input) && Number.isFinite(input)) return payload;
		const received = typeof input === "number" ? Number.isNaN(input) ? "NaN" : !Number.isFinite(input) ? String(input) : void 0 : void 0;
		payload.issues.push({
			expected: "number",
			code: "invalid_type",
			input,
			inst,
			...received ? { received } : {}
		});
		return payload;
	};
});
var $ZodNumberFormat = /*@__PURE__*/ $constructor("$ZodNumberFormat", (inst, def) => {
	$ZodCheckNumberFormat.init(inst, def);
	$ZodNumber.init(inst, def);
});
var $ZodBoolean = /*@__PURE__*/ $constructor("$ZodBoolean", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.pattern = boolean$1;
	inst._zod.parse = (payload, _ctx) => {
		if (def.coerce) try {
			payload.value = Boolean(payload.value);
		} catch (_) {}
		const input = payload.value;
		if (typeof input === "boolean") return payload;
		payload.issues.push({
			expected: "boolean",
			code: "invalid_type",
			input,
			inst
		});
		return payload;
	};
});
var $ZodUnknown = /*@__PURE__*/ $constructor("$ZodUnknown", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload) => payload;
});
var $ZodNever = /*@__PURE__*/ $constructor("$ZodNever", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _ctx) => {
		payload.issues.push({
			expected: "never",
			code: "invalid_type",
			input: payload.value,
			inst
		});
		return payload;
	};
});
function capSize(inst, size) {
	const caps = sizeCaps(inst._zod.def.checks);
	if (!caps.length) return;
	const cap = Math.min(...caps.map((c) => c[0]));
	const parse = inst._zod.parse;
	inst._zod.parse = (payload, ctx) => {
		const n = size(payload.value);
		if (n > cap && !ctx?.skipChecks && ctx?.direction !== "backward") {
			for (const [max, ch] of sizeCaps(inst._zod.def.checks)) if (n > max && ch._zod.def.when(payload)) {
				const start = payload.issues.length;
				ch._zod.check(payload);
				payload.issues[start].continue = false;
				attachSchema(payload.issues, start, inst);
				return payload;
			}
		}
		return parse(payload, ctx);
	};
}
var arraySize = (input) => Array.isArray(input) ? input.length : -1;
function handleArrayResult(result, final, index) {
	if (result.issues.length) final.issues.push(...prefixIssues(index, result.issues));
	final.value[index] = result.value;
}
var $ZodArray = /*@__PURE__*/ $constructor("$ZodArray", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!Array.isArray(input)) {
			payload.issues.push({
				expected: "array",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, Array(input.length), ctx) : Array(input.length);
		const proms = [];
		const abortEarly = ctx?.abortEarly;
		for (let i = 0; i < input.length; i++) {
			const item = input[i];
			const result = def.element._zod.run({
				value: item,
				issues: []
			}, ctx);
			if (result instanceof Promise) proms.push(result.then((result) => handleArrayResult(result, payload, i)));
			else {
				handleArrayResult(result, payload, i);
				if (abortEarly && result.issues.length !== 0 && aborted(result)) break;
			}
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
	capSize(inst, arraySize);
});
function handlePropertyResult(result, final, key, input, optin, optout) {
	const isPresent = key in input;
	const isOptionalOut = optout === "optional";
	if (!isPresent && isOptionalOut && optin === "optional") return;
	if (result.issues.length) {
		if (optin !== void 0 && isOptionalOut && !isPresent) return;
		final.issues.push(...prefixIssues(key, result.issues));
	}
	if (!isPresent && optin === void 0) {
		if (!result.issues.length) final.issues.push({
			code: "invalid_type",
			expected: "nonoptional",
			input: void 0,
			path: [key]
		});
		return;
	}
	if (result.value === void 0) {
		if (isPresent || optin === "defaulted" && !isOptionalOut) final.value[key] = void 0;
	} else final.value[key] = result.value;
}
var NO_SYMBOL_KEYS = [];
function normalizeDef(def) {
	const keys = Object.keys(def.shape);
	const ownSymbols = Object.getOwnPropertySymbols(def.shape);
	const symbolKeys = ownSymbols.length ? ownSymbols : NO_SYMBOL_KEYS;
	const allKeys = symbolKeys.length ? [...keys, ...symbolKeys] : keys;
	for (const k of allKeys) if (!def.shape?.[k]?._zod?.traits?.has("$ZodType")) throw new Error(`Invalid element at key "${String(k)}": expected a Zod schema`);
	const okeys = optionalKeys(def.shape);
	return {
		...def,
		allKeys,
		symbolKeys,
		keySet: new Set(keys),
		numKeys: keys.length,
		optionalKeys: new Set(okeys)
	};
}
function handleCatchall(proms, input, payload, ctx, def, inst, abortEarly) {
	const unrecognized = [];
	const keySet = def.keySet;
	const _catchall = def.catchall._zod;
	const t = _catchall.def.type;
	const optin = _catchall.optin;
	const optout = _catchall.optout;
	let seen = 0;
	for (const key in input) {
		if (abortEarly && payload.issues.length !== seen) {
			if (aborted(payload, seen)) break;
			seen = payload.issues.length;
		}
		if (keySet.has(key)) continue;
		if (key === "__proto__") {
			if (t === "never") unrecognized.push(key);
			continue;
		}
		if (t === "never") {
			unrecognized.push(key);
			continue;
		}
		const r = _catchall.run({
			value: input[key],
			issues: []
		}, ctx);
		if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
		else handlePropertyResult(r, payload, key, input, optin, optout);
	}
	if (unrecognized.length) payload.issues.push({
		code: "unrecognized_keys",
		keys: unrecognized,
		input,
		inst,
		continue: true
	});
	if (!proms.length) return payload;
	return Promise.all(proms).then(() => {
		return payload;
	});
}
var $ZodObject = /*@__PURE__*/ $constructor("$ZodObject", (inst, def) => {
	$ZodType.init(inst, def);
	const desc = Object.getOwnPropertyDescriptor(def, "shape");
	const sh = desc?.get ? desc.get.raw : def.shape ?? {};
	if (sh) {
		const get = () => {
			const newSh = { ...sh };
			Object.defineProperty(def, "shape", { value: newSh });
			get.raw = newSh;
			return newSh;
		};
		get.raw = sh;
		Object.defineProperty(def, "shape", { get });
	}
	const _normalized = cached(() => normalizeDef(def));
	defineLazyInternal(inst, "propValues", (zod) => {
		const shape = zod.def.shape;
		const propValues = {};
		for (const key in shape) {
			const field = shape[key]._zod;
			if (field.values) {
				if (!Object.prototype.hasOwnProperty.call(propValues, key)) assignProp(propValues, key, /* @__PURE__ */ new Set());
				for (const v of field.values) propValues[key].add(v);
				if (field.optin !== void 0) propValues[key].add(void 0);
			}
		}
		return propValues;
	});
	const isObject$1 = isObject;
	const catchall = def.catchall;
	let value;
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$1(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
		const proms = [];
		const shape = value.shape;
		const abortEarly = ctx?.abortEarly;
		let seen = payload.issues.length;
		for (const key of value.allKeys) {
			if (abortEarly && payload.issues.length !== seen) {
				if (aborted(payload, seen)) break;
				seen = payload.issues.length;
			}
			if (key === "__proto__") continue;
			const el = shape[key];
			const optin = el._zod.optin;
			const optout = el._zod.optout;
			const r = el._zod.run({
				value: input[key],
				issues: []
			}, ctx);
			if (r instanceof Promise) proms.push(r.then((r) => handlePropertyResult(r, payload, key, input, optin, optout)));
			else handlePropertyResult(r, payload, key, input, optin, optout);
		}
		if (!catchall) return proms.length ? Promise.all(proms).then(() => payload) : payload;
		return handleCatchall(proms, input, payload, ctx, _normalized.value, inst, abortEarly === true);
	};
});
var $ZodObjectJIT = /*@__PURE__*/ $constructor("$ZodObjectJIT", (inst, def) => {
	$ZodObject.init(inst, def);
	const superParse = inst._zod.parse;
	const _normalized = cached(() => normalizeDef(def));
	const memo = globalConfig.memoizer;
	const generateFastpass = (shape) => {
		const normalized = _normalized.value;
		const syms = normalized.symbolKeys;
		const doc = new Doc(["payload", "ctx"], {
			shape,
			inst,
			memo,
			syms
		});
		const parseStr = (k) => `shape[${k}]._zod.run({ value: input[${k}], issues: [] }, ctx)`;
		const prefixStr = (id, k) => `
          let ${id}_ab = false;
          for (let i = 0; i < ${id}.issues.length; i++) {
            const iss = ${id}.issues[i];
            iss.path = iss.path ? [${k}, ...iss.path] : [${k}];
            payload.issues.push(iss);
            if (iss.continue !== true) ${id}_ab = true;
          }
          if (${id}_ab && ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }`;
		doc.write(`const input = payload.value;`);
		const ids = Object.create(null);
		let counter = 0;
		for (const key of normalized.allKeys) ids[key] = `key_${counter++}`;
		doc.write(memo ? `const newResult = memo.alloc(inst, payload, {}, ctx);` : `const newResult = {};`);
		for (const key of normalized.allKeys) {
			if (key === "__proto__") continue;
			const id = ids[key];
			const k = typeof key === "symbol" ? `syms[${syms.indexOf(key)}]` : esc(key);
			const isPresent = `${k} in input`;
			const schema = shape[key];
			const optin = schema?._zod?.optin;
			const isOptionalIn = optin !== void 0;
			const isOptionalOut = schema?._zod?.optout === "optional";
			doc.write(`const ${id} = ${parseStr(k)};`);
			if (isOptionalIn && isOptionalOut) {
				const assign = optin === "optional" ? `${id}_present` : `${id}.value !== undefined || ${id}_present`;
				doc.write(`
        const ${id}_present = ${isPresent};
        if (!${id}.issues.length || ${id}_present) {
          if (${id}.issues.length) {${prefixStr(id, k)}
          }

          if (${assign}) {
            newResult[${k}] = ${id}.value;
          }
        }

      `);
			} else if (!isOptionalIn) doc.write(`
        const ${id}_present = ${isPresent};
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
        if (!${id}_present && !${id}.issues.length) {
          payload.issues.push({
            code: "invalid_type",
            expected: "nonoptional",
            input: undefined,
            path: [${k}]
          });
          if (ctx && ctx.abortEarly) {
            payload.value = newResult;
            return payload;
          }
        }

        if (${id}_present) {
          newResult[${k}] = ${id}.value;
        }

      `);
			else {
				doc.write(`
        if (${id}.issues.length) {${prefixStr(id, k)}
        }
      `);
				if (optin === "defaulted") doc.write(`newResult[${k}] = ${id}.value;`);
				else doc.write(`
        if (${id}.value !== undefined || ${isPresent}) {
          newResult[${k}] = ${id}.value;
        }
      `);
			}
		}
		doc.write(`payload.value = newResult;`);
		doc.write(`return payload;`);
		return doc.compile();
	};
	let fastpass;
	const isObject$2 = isObject;
	const jit = !globalConfig.jitless;
	const fastEnabled = jit && allowsEval.value;
	const catchall = def.catchall;
	let value;
	inst._zod.parse = (payload, ctx) => {
		value ?? (value = _normalized.value);
		const input = payload.value;
		if (!isObject$2(input)) {
			payload.issues.push({
				expected: "object",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		if (jit && fastEnabled && ctx?.async === false && ctx.jitless !== true) {
			if (!fastpass) fastpass = generateFastpass(def.shape);
			payload = fastpass(payload, ctx);
			if (!catchall) return payload;
			return handleCatchall([], input, payload, ctx, value, inst, ctx?.abortEarly === true);
		}
		return superParse(payload, ctx);
	};
});
function handleUnionResults(results, final, inst, ctx) {
	for (const result of results) if (result.issues.length === 0) {
		final.value = result.value;
		return final;
	}
	const nonaborted = results.filter((r) => !aborted(r));
	if (nonaborted.length === 1) {
		final.value = nonaborted[0].value;
		return nonaborted[0];
	}
	final.issues.push({
		code: "invalid_union",
		input: final.value,
		inst,
		errors: results.map((result) => result.issues.map((iss) => finalizeIssue(iss, ctx, config())))
	});
	return final;
}
var $ZodUnion = /*@__PURE__*/ $constructor("$ZodUnion", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.options.some((o) => o._zod.optin === "defaulted") ? "defaulted" : zod.def.options.some((o) => o._zod.optin !== void 0) ? "optional" : void 0);
	defineLazyInternal(inst, "optout", (zod) => zod.def.options.some((o) => o._zod.optout === "optional") ? "optional" : void 0);
	defineLazyInternal(inst, "values", (zod) => {
		if (zod.def.options.every((o) => o._zod.values)) return new Set(zod.def.options.flatMap((option) => Array.from(option._zod.values)));
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		if (zod.def.options.every((o) => o._zod.pattern)) {
			const patterns = zod.def.options.map((o) => o._zod.pattern);
			return new RegExp(`^(${patterns.map((p) => cleanRegex(p.source)).join("|")})$`);
		}
	});
	const first = def.options.length === 1 ? def.options[0]._zod.run : null;
	inst._zod.parse = (payload, ctx) => {
		if (first) return first(payload, ctx);
		let async = false;
		const results = [];
		for (const option of def.options) {
			const result = option._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) {
				results.push(result);
				async = true;
			} else {
				if (result.issues.length === 0) return result;
				results.push(result);
			}
		}
		if (!async) return handleUnionResults(results, payload, inst, ctx);
		return Promise.all(results).then((results) => {
			return handleUnionResults(results, payload, inst, ctx);
		});
	};
});
function discriminatorMap(def) {
	const map = /* @__PURE__ */ new Map();
	for (const option of def.options) {
		const values = option._zod.propValues?.[def.discriminator];
		if (!values || values.size === 0) throw new Error(`Invalid discriminated union option at index "${def.options.indexOf(option)}"`);
		for (const value of values) if (map.has(value)) {
			if (value !== void 0) throw new Error(`Duplicate discriminator value "${String(value)}"`);
			map.set(value, null);
		} else map.set(value, option);
	}
	return map;
}
var $ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("$ZodDiscriminatedUnion", (inst, def) => {
	def.inclusive = false;
	$ZodUnion.init(inst, def);
	const _super = inst._zod.parse;
	defineLazyInternal(inst, "propValues", (zod) => {
		const propValues = {};
		let undefinedCount = 0;
		for (const option of zod.def.options) {
			const pv = option._zod.propValues;
			if (!pv || Object.keys(pv).length === 0) throw new Error(`Invalid discriminated union option at index "${zod.def.options.indexOf(option)}"`);
			if (pv[zod.def.discriminator]?.has(void 0)) undefinedCount++;
			for (const [k, v] of Object.entries(pv)) {
				if (!Object.prototype.hasOwnProperty.call(propValues, k)) assignProp(propValues, k, /* @__PURE__ */ new Set());
				for (const val of v) propValues[k].add(val);
			}
		}
		if (!zod.def.unionFallback && undefinedCount > 1) propValues[zod.def.discriminator]?.delete(void 0);
		return propValues;
	});
	def.options.forEach((option, i) => {
		const propShape = rawShape(option._zod.def);
		if (propShape && !Object.prototype.hasOwnProperty.call(propShape, def.discriminator)) throw new Error(`Invalid discriminated union option at index "${i}"`);
	});
	const disc = cached(() => discriminatorMap(def));
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isObject(input)) {
			payload.issues.push({
				code: "invalid_type",
				expected: "object",
				input,
				inst
			});
			return payload;
		}
		const value = input?.[def.discriminator];
		const opt = disc.value.get(value);
		if (opt && (value !== void 0 || ctx.direction !== "backward")) return opt._zod.run(payload, ctx);
		if (def.unionFallback || ctx.direction === "backward") return _super(payload, ctx);
		payload.issues.push({
			code: "invalid_union",
			errors: [],
			note: "No matching discriminator",
			discriminator: def.discriminator,
			options: Array.from(disc.value.keys()).filter((value) => disc.value.get(value) !== null),
			input,
			path: [def.discriminator],
			inst
		});
		return payload;
	};
});
var $ZodIntersection = /*@__PURE__*/ $constructor("$ZodIntersection", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		const left = def.left._zod.run({
			value: input,
			issues: []
		}, ctx);
		const right = def.right._zod.run({
			value: input,
			issues: []
		}, ctx);
		if (left instanceof Promise || right instanceof Promise) return Promise.all([left, right]).then(([left, right]) => {
			return handleIntersectionResults(payload, left, right);
		});
		return handleIntersectionResults(payload, left, right);
	};
});
function mergeValues(a, b) {
	if (a === b) return {
		valid: true,
		data: a
	};
	if (a instanceof Date && b instanceof Date && +a === +b) return {
		valid: true,
		data: a
	};
	if (isPlainObject(a) && isPlainObject(b)) {
		const bKeys = Object.keys(b);
		const sharedKeys = Object.keys(a).filter((key) => bKeys.indexOf(key) !== -1);
		const newObj = {
			...a,
			...b
		};
		if (Object.prototype.hasOwnProperty.call(newObj, "__proto__")) delete newObj.__proto__;
		for (const key of sharedKeys) {
			if (key === "__proto__") continue;
			const sharedValue = mergeValues(a[key], b[key]);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [key, ...sharedValue.mergeErrorPath]
			};
			newObj[key] = sharedValue.data;
		}
		return {
			valid: true,
			data: newObj
		};
	}
	if (Array.isArray(a) && Array.isArray(b)) {
		if (a.length !== b.length) return {
			valid: false,
			mergeErrorPath: []
		};
		const newArray = [];
		for (let index = 0; index < a.length; index++) {
			const itemA = a[index];
			const itemB = b[index];
			const sharedValue = mergeValues(itemA, itemB);
			if (!sharedValue.valid) return {
				valid: false,
				mergeErrorPath: [index, ...sharedValue.mergeErrorPath]
			};
			newArray.push(sharedValue.data);
		}
		return {
			valid: true,
			data: newArray
		};
	}
	return {
		valid: false,
		mergeErrorPath: []
	};
}
function handleIntersectionResults(result, left, right) {
	const unrecKeys = /* @__PURE__ */ new Map();
	let unrecIssue;
	const keyIssues = /* @__PURE__ */ new Map();
	const collect = (iss, side) => {
		let keys;
		if (iss.code === "unrecognized_keys" && !iss.path?.length) {
			unrecIssue ?? (unrecIssue = iss);
			keys = iss.keys;
		} else if (iss.code === "invalid_key" && iss.origin === "record" && iss.path?.length === 1) {
			const k = String(iss.path[0]);
			if (!keyIssues.has(k)) keyIssues.set(k, iss);
			keys = [k];
		} else return false;
		for (const k of keys) {
			if (!unrecKeys.has(k)) unrecKeys.set(k, {});
			unrecKeys.get(k)[side] = true;
		}
		return true;
	};
	for (const iss of left.issues) if (!collect(iss, "l")) result.issues.push(iss);
	for (const iss of right.issues) if (!collect(iss, "r")) result.issues.push(iss);
	const bothKeys = [...unrecKeys].filter(([, f]) => f.l && f.r).map(([k]) => k);
	if (bothKeys.length) {
		const aggregated = unrecIssue ? bothKeys.filter((k) => unrecIssue.keys.includes(k)) : [];
		if (aggregated.length) result.issues.push({
			...unrecIssue,
			keys: aggregated
		});
		for (const k of bothKeys) if (!aggregated.includes(k) && keyIssues.has(k)) result.issues.push(keyIssues.get(k));
	}
	const merged = mergeValues(left.value, right.value);
	if (!merged.valid) {
		if (aborted(result)) return result;
		throw new Error(`Unmergable intersection. Error path: ${JSON.stringify(merged.mergeErrorPath)}`);
	}
	result.value = merged.data;
	return result;
}
var $ZodRecord = /*@__PURE__*/ $constructor("$ZodRecord", (inst, def) => {
	$ZodType.init(inst, def);
	const memo = globalConfig.memoizer;
	memo?.attach(inst);
	inst._zod.parse = (payload, ctx) => {
		const input = payload.value;
		if (!isPlainObject(input)) {
			payload.issues.push({
				expected: "record",
				code: "invalid_type",
				input,
				inst
			});
			return payload;
		}
		const proms = [];
		const values = def.keyType._zod.values;
		if (values && !def.partial) {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			const recordKeys = /* @__PURE__ */ new Set();
			for (const key of values) if (typeof key === "string" || typeof key === "number" || typeof key === "symbol") {
				recordKeys.add(typeof key === "number" ? key.toString() : key);
				if (key === "__proto__") continue;
				const keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (keyResult.issues.length) {
					payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			let unrecognized;
			for (const key in input) if (!recordKeys.has(key)) {
				if (def.mode === "loose") {
					if (key === "__proto__") continue;
					payload.value[key] = input[key];
				} else {
					unrecognized = unrecognized ?? [];
					unrecognized.push(key);
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		} else {
			payload.value = memo ? memo.alloc(inst, payload, {}, ctx) : {};
			let unrecognized;
			for (const key of Reflect.ownKeys(input)) {
				if (key === "__proto__") continue;
				if (!Object.prototype.propertyIsEnumerable.call(input, key)) continue;
				let keyResult = def.keyType._zod.run({
					value: key,
					issues: []
				}, ctx);
				if (keyResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
				if (typeof key === "string" && number$1.test(key) && keyResult.issues.length) {
					const retryResult = def.keyType._zod.run({
						value: Number(key),
						issues: []
					}, ctx);
					if (retryResult instanceof Promise) throw new Error("Async schemas not supported in object keys currently");
					if (retryResult.issues.length === 0) keyResult = retryResult;
				}
				if (keyResult.issues.length) {
					if (def.mode === "loose") payload.value[key] = input[key];
					else if (values) {
						unrecognized = unrecognized ?? [];
						unrecognized.push(key);
					} else payload.issues.push({
						code: "invalid_key",
						origin: "record",
						issues: keyResult.issues.map((iss) => finalizeIssue(iss, ctx, config())),
						input: key,
						path: [key],
						inst
					});
					continue;
				}
				const outKey = keyResult.value;
				if (outKey === "__proto__") continue;
				const result = def.valueType._zod.run({
					value: input[key],
					issues: []
				}, ctx);
				if (result instanceof Promise) proms.push(result.then((result) => {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}));
				else {
					if (result.issues.length) payload.issues.push(...prefixIssues(key, result.issues));
					payload.value[outKey] = result.value;
				}
			}
			if (unrecognized && unrecognized.length > 0) payload.issues.push({
				code: "unrecognized_keys",
				input,
				inst,
				keys: unrecognized,
				continue: true
			});
		}
		if (proms.length) return Promise.all(proms).then(() => payload);
		return payload;
	};
});
var $ZodEnum = /*@__PURE__*/ $constructor("$ZodEnum", (inst, def) => {
	$ZodType.init(inst, def);
	const values = getEnumValues(def.entries);
	const valuesSet = new Set(values);
	inst._zod.values = valuesSet;
	defineLazyInternal(inst, "pattern", (zod) => {
		const patternValues = getEnumValues(zod.def.entries).filter((k) => propertyKeyTypes.has(typeof k));
		return new RegExp(patternValues.length ? `^(${patternValues.map((o) => escapeRegex(o.toString())).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (valuesSet.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values,
			input,
			inst
		});
		return payload;
	};
});
var $ZodLiteral = /*@__PURE__*/ $constructor("$ZodLiteral", (inst, def) => {
	$ZodType.init(inst, def);
	const values = new Set(def.values);
	inst._zod.values = values;
	defineLazyInternal(inst, "pattern", (zod) => {
		const vals = zod.def.values;
		return new RegExp(vals.length ? `^(${vals.map((o) => typeof o === "string" ? escapeRegex(o) : o ? escapeRegex(o.toString()) : String(o)).join("|")})$` : "^[^\\s\\S]$");
	});
	inst._zod.parse = (payload, _ctx) => {
		const input = payload.value;
		if (values.has(input)) return payload;
		payload.issues.push({
			code: "invalid_value",
			values: def.values,
			input,
			inst
		});
		return payload;
	};
});
var $ZodTransform = /*@__PURE__*/ $constructor("$ZodTransform", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "optional";
	globalConfig.memoizer?.guard(inst);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		const _out = def.transform(payload.value, payload);
		if (ctx.async) return (_out instanceof Promise ? _out : Promise.resolve(_out)).then((output) => {
			payload.value = output;
			return payload;
		});
		if (_out instanceof Promise) throw new $ZodAsyncError();
		payload.value = _out;
		return payload;
	};
});
function handleOptionalResult(payload, result) {
	payload.value = result.issues.length ? void 0 : result.value;
	return payload;
}
var $ZodOptional = /*@__PURE__*/ $constructor("$ZodOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	inst._zod.optout = "optional";
	defineLazyInternal(inst, "values", (zod) => {
		const values = zod.def.innerType._zod.values;
		return values ? /* @__PURE__ */ new Set([...values, void 0]) : void 0;
	});
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)})?$`) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === void 0) {
			if (def.innerType._zod.optin !== "defaulted") return payload;
			const result = def.innerType._zod.run({
				value: payload.value,
				issues: []
			}, ctx);
			if (result instanceof Promise) return result.then((result) => handleOptionalResult(payload, result));
			return handleOptionalResult(payload, result);
		}
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodExactOptional = /*@__PURE__*/ $constructor("$ZodExactOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "pattern", (zod) => zod.def.innerType._zod.pattern);
	inst._zod.parse = (payload, ctx) => {
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNullable = /*@__PURE__*/ $constructor("$ZodNullable", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "pattern", (zod) => {
		const pattern = zod.def.innerType._zod.pattern;
		return pattern ? new RegExp(`^(${cleanRegex(pattern.source)}|null)$`) : void 0;
	});
	defineLazyInternal(inst, "values", (zod) => {
		return zod.def.innerType._zod.values ? /* @__PURE__ */ new Set([...zod.def.innerType._zod.values, null]) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		if (payload.value === null) return payload;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodDefault = /*@__PURE__*/ $constructor("$ZodDefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) {
			payload.value = def.defaultValue;
			/**
			* $ZodDefault returns the default value immediately in forward direction.
			* It doesn't pass the default value into the validator ("prefault"). There's no reason to pass the default value through validation. The validity of the default is enforced by TypeScript statically. Otherwise, it's the responsibility of the user to ensure the default is valid. In the case of pipes with divergent in/out types, you can specify the default on the `in` schema of your ZodPipe to set a "prefault" for the pipe.   */
			return payload;
		}
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleDefaultResult(result, def));
		return handleDefaultResult(result, def);
	};
});
function handleDefaultResult(payload, def) {
	if (payload.value === void 0) payload.value = def.defaultValue;
	return payload;
}
var $ZodPrefault = /*@__PURE__*/ $constructor("$ZodPrefault", (inst, def) => {
	$ZodType.init(inst, def);
	inst._zod.optin = "defaulted";
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		if (payload.value === void 0) payload.value = def.defaultValue;
		return def.innerType._zod.run(payload, ctx);
	};
});
var $ZodNonOptional = /*@__PURE__*/ $constructor("$ZodNonOptional", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => {
		const v = zod.def.innerType._zod.values;
		return v ? new Set([...v].filter((x) => x !== void 0)) : void 0;
	});
	inst._zod.parse = (payload, ctx) => {
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then((result) => handleNonOptionalResult(result, inst));
		return handleNonOptionalResult(result, inst);
	};
});
function handleNonOptionalResult(payload, inst) {
	if (!payload.issues.length && payload.value === void 0) payload.issues.push({
		code: "invalid_type",
		expected: "nonoptional",
		input: payload.value,
		inst
	});
	return payload;
}
function handleCatchResult(payload, result, def, ctx) {
	if (!result.issues.length) {
		payload.value = result.value;
		if (result.memo) payload.memo = true;
		return payload;
	}
	payload.value = def.catchValue({
		...result,
		value: payload.value,
		error: { issues: result.issues.map((iss) => finalizeIssue(iss, ctx, config())) },
		input: payload.value
	});
	return payload;
}
var $ZodCatch = /*@__PURE__*/ $constructor("$ZodCatch", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType._zod.optin === "defaulted" ? "defaulted" : "optional");
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType._zod.optout);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run({
			value: payload.value,
			issues: []
		}, ctx);
		if (result instanceof Promise) return result.then((result) => handleCatchResult(payload, result, def, ctx));
		return handleCatchResult(payload, result, def, ctx);
	};
});
var $ZodPipe = /*@__PURE__*/ $constructor("$ZodPipe", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "values", (zod) => zod.def.in._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.in._zod.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.out._zod.optout);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.in._zod.propValues);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") {
			const right = def.out._zod.run(payload, ctx);
			if (right instanceof Promise) return right.then((right) => handlePipeResult(right, def.in, ctx));
			return handlePipeResult(right, def.in, ctx);
		}
		const left = def.in._zod.run(payload, ctx);
		if (left instanceof Promise) return left.then((left) => handlePipeResult(left, def.out, ctx));
		return handlePipeResult(left, def.out, ctx);
	};
});
function handlePipeResult(left, next, ctx) {
	if (left.issues.some((iss) => iss.code !== "unrecognized_keys")) {
		left.aborted = true;
		return left;
	}
	return next._zod.run({
		value: left.value,
		issues: left.issues
	}, ctx);
}
var $ZodReadonly = /*@__PURE__*/ $constructor("$ZodReadonly", (inst, def) => {
	$ZodType.init(inst, def);
	defineLazyInternal(inst, "propValues", (zod) => zod.def.innerType._zod.propValues);
	defineLazyInternal(inst, "values", (zod) => zod.def.innerType._zod.values);
	defineLazyInternal(inst, "optin", (zod) => zod.def.innerType?._zod?.optin);
	defineLazyInternal(inst, "optout", (zod) => zod.def.innerType?._zod?.optout);
	inst._zod.parse = (payload, ctx) => {
		if (ctx.direction === "backward") return def.innerType._zod.run(payload, ctx);
		const result = def.innerType._zod.run(payload, ctx);
		if (result instanceof Promise) return result.then(handleReadonlyResult);
		return handleReadonlyResult(result);
	};
});
function handleReadonlyResult(payload) {
	if (!payload.memo) payload.value = Object.freeze(payload.value);
	return payload;
}
var $ZodCustom = /*@__PURE__*/ $constructor("$ZodCustom", (inst, def) => {
	$ZodCheck.init(inst, def);
	$ZodType.init(inst, def);
	inst._zod.parse = (payload, _) => {
		return payload;
	};
	inst._zod.check = (payload) => {
		const input = payload.value;
		const r = def.fn(input);
		if (r instanceof Promise) return r.then((r) => handleRefineResult(r, payload, input, inst));
		handleRefineResult(r, payload, input, inst);
	};
});
function handleRefineResult(result, payload, input, inst) {
	if (!result) {
		const _iss = {
			code: "custom",
			input,
			inst,
			path: [...inst._zod.def.path ?? []],
			continue: !inst._zod.def.abort
		};
		if (inst._zod.def.params) _iss.params = inst._zod.def.params;
		payload.issues.push(issue(_iss));
	}
}
// node_modules/zod/v4/core/memoizer.js
var $ZodCyclicError = class extends Error {
	constructor() {
		super(`Cannot parse a reference cycle that closes through a transform`);
		this.name = "ZodCyclicError";
	}
};
/** Keyed off the context object every schema in one parse call already shares. */
var STATE = "~memo";
var NO_ISSUES = [];
function isRef(value) {
	return value !== null && typeof value === "object";
}
function cloneIssues(issues) {
	return issues.map((iss) => iss.path ? {
		...iss,
		path: iss.path.slice()
	} : { ...iss });
}
var recursive = /*@__PURE__*/ new WeakMap();
/** What the walk established, in order of certainty: ordered so the strongest answer among children wins. */
var NONE = 0;
var ASSUMED = 1;
var PROVEN = 2;
/** Whether this schema's subtree contains a cycle, so one parse can re-enter it. */
function isRecursive(inst, stack, resolve) {
	const cached = recursive.get(inst);
	if (cached !== void 0) return cached ? PROVEN : NONE;
	if (stack.has(inst)) return PROVEN;
	stack.add(inst);
	let result = NONE;
	const check = (child) => {
		if (result !== PROVEN && child?._zod) {
			const answer = isRecursive(child, stack, resolve);
			if (answer > result) result = answer;
		}
	};
	const shape = (sh, spread) => {
		let answer = NONE;
		for (const key of Reflect.ownKeys(sh)) {
			const desc = Object.getOwnPropertyDescriptor(sh, key);
			if (spread && !desc.enumerable) continue;
			const child = desc.get ? ASSUMED : desc.value?._zod ? isRecursive(desc.value, stack, resolve) : NONE;
			if (child > answer) answer = child;
		}
		return answer;
	};
	const merge = (answer) => {
		if (answer > result) result = answer;
	};
	const def = inst._zod.def;
	switch (def.type) {
		case "object": {
			const raw = rawShape(def);
			merge(raw ? shape(raw, true) : ASSUMED);
			check(def.catchall);
			break;
		}
		case "array":
			check(def.element);
			break;
		case "tuple":
			for (const el of def.items) check(el);
			check(def.rest);
			break;
		case "record":
		case "map":
			check(def.keyType);
			check(def.valueType);
			break;
		case "set":
			check(def.valueType);
			break;
		case "union":
			for (const el of def.options) check(el);
			break;
		case "intersection":
			check(def.left);
			check(def.right);
			break;
		case "optional":
		case "nullable":
		case "default":
		case "prefault":
		case "catch":
		case "readonly":
		case "nonoptional":
		case "promise":
		case "success":
			check(def.innerType);
			break;
		case "pipe":
			check(def.in);
			check(def.out);
			break;
		case "function":
			check(def.input);
			check(def.output);
			break;
		case "lazy": {
			const inner = def._cachedInner ?? (resolve ? inst._zod.innerType : void 0);
			merge(inner ? isRecursive(inner, stack, false) : ASSUMED);
			break;
		}
		case "template_literal":
		case "string":
		case "number":
		case "int":
		case "boolean":
		case "bigint":
		case "symbol":
		case "undefined":
		case "null":
		case "void":
		case "never":
		case "any":
		case "unknown":
		case "date":
		case "nan":
		case "enum":
		case "literal":
		case "file":
		case "transform":
		case "custom": break;
		default: for (const key in def) {
			const desc = Object.getOwnPropertyDescriptor(def, key);
			if (!desc || desc.get) continue;
			const value = desc.value;
			if (!value || typeof value !== "object") continue;
			if (value._zod) check(value);
			else if (Array.isArray(value)) for (const el of value) check(el);
		}
	}
	stack.delete(inst);
	return settle(inst, result);
}
/** An assumed answer must not outlive the resolution that settles it, so only a certain one is cached. */
function settle(inst, answer) {
	if (answer !== ASSUMED) recursive.set(inst, answer === PROVEN);
	return answer;
}
function bucketFor(state, inst) {
	let bucket = state.buckets.get(inst);
	if (!bucket) {
		bucket = /* @__PURE__ */ new WeakMap();
		state.buckets.set(inst, bucket);
	}
	return bucket;
}
var handoff;
var open = [];
var memo$1 = {
	alloc(_inst, payload, empty) {
		const bucket = handoff;
		if (!bucket) return empty;
		handoff = void 0;
		const entry = {
			value: empty,
			issues: null
		};
		bucket.set(payload.value, entry);
		open.push(entry);
		return empty;
	},
	guard(inst) {
		var _a;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (ctx.direction !== "backward" && isBackEdge(ctx, payload.value)) throw new $ZodCyclicError();
				return base(payload, ctx);
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	},
	attach(inst) {
		var _a;
		let isRecursiveInst;
		let rechecked = false;
		let lastCtx;
		let lastBucket;
		(_a = inst._zod).deferred ?? (_a.deferred = []);
		inst._zod.deferred.push(() => {
			const base = inst._zod.parse;
			const wrapped = (payload, ctx) => {
				if (isRecursiveInst === void 0) {
					const walked = isRecursive(inst, /* @__PURE__ */ new Set(), false);
					if (walked === NONE) {
						inst._zod.parse = base;
						if (inst._zod.run === wrapped) inst._zod.run = base;
						return base(payload, ctx);
					}
					if (walked === PROVEN || rechecked) isRecursiveInst = true;
					else rechecked = true;
				}
				const input = payload.value;
				if (!isRef(input)) return base(payload, ctx);
				let state = ctx[STATE];
				if (!state) {
					state = {
						buckets: /* @__PURE__ */ new WeakMap(),
						backEdges: void 0
					};
					ctx[STATE] = state;
				}
				let bucket;
				if (lastCtx === ctx) bucket = lastBucket;
				else {
					bucket = bucketFor(state, inst);
					lastCtx = ctx;
					lastBucket = bucket;
				}
				const hit = bucket.get(input);
				if (hit) {
					payload.value = hit.value;
					if (hit.issues) {
						if (hit.issues.length) payload.issues.push(...cloneIssues(hit.issues));
					} else {
						payload.memo = true;
						state.backEdges ?? (state.backEdges = /* @__PURE__ */ new WeakSet());
						state.backEdges.add(hit.value);
					}
					return payload;
				}
				handoff = bucket;
				const depth = open.length;
				const result = base(payload, ctx);
				handoff = void 0;
				const entry = open.length > depth ? open.pop() : void 0;
				if (result instanceof Promise) return result.then((r) => {
					if (entry) entry.issues = r.issues.length ? cloneIssues(r.issues) : NO_ISSUES;
					return r;
				});
				if (entry) entry.issues = result.issues.length ? cloneIssues(result.issues) : NO_ISSUES;
				return result;
			};
			inst._zod.parse = wrapped;
			if (inst._zod.run === base) inst._zod.run = wrapped;
		});
	}
};
/** The memoizer that gives containers cycle support. `zod` installs it by default; `zod/mini` opts in with `config({ memoizer: memoizer() })`. */
function memoizer() {
	return memo$1;
}
/** Whether this value is a node a back-edge resolved to before it finished. */
function isBackEdge(ctx, value) {
	const backEdges = ctx[STATE]?.backEdges;
	return backEdges !== void 0 && isRef(value) && backEdges.has(value);
}
// node_modules/zod/v4/locales/en.js
var error = () => {
	const Sizable = {
		string: {
			unit: "characters",
			verb: "to have"
		},
		file: {
			unit: "bytes",
			verb: "to have"
		},
		array: {
			unit: "items",
			verb: "to have"
		},
		set: {
			unit: "items",
			verb: "to have"
		},
		map: {
			unit: "entries",
			verb: "to have"
		}
	};
	function getSizing(origin) {
		return Sizable[origin] ?? null;
	}
	const FormatDictionary = {
		regex: "input",
		email: "email address",
		url: "URL",
		emoji: "emoji",
		uuid: "UUID",
		uuidv4: "UUIDv4",
		uuidv6: "UUIDv6",
		nanoid: "nanoid",
		guid: "GUID",
		cuid: "cuid",
		cuid2: "cuid2",
		ulid: "ULID",
		xid: "XID",
		ksuid: "KSUID",
		datetime: "ISO datetime",
		date: "ISO date",
		time: "ISO time",
		duration: "ISO duration",
		ipv4: "IPv4 address",
		ipv6: "IPv6 address",
		mac: "MAC address",
		cidrv4: "IPv4 range",
		cidrv6: "IPv6 range",
		base64: "base64-encoded string",
		base64url: "base64url-encoded string",
		json_string: "JSON string",
		e164: "E.164 number",
		currency_code: "currency code",
		credit_card: "credit card number",
		iban: "IBAN",
		jwt: "JWT",
		template_literal: "input"
	};
	const TypeDictionary = { nan: "NaN" };
	function getTypeName(type, input) {
		if (type === "number" && typeof input === "number" && !Number.isFinite(input)) return String(input);
		return TypeDictionary[type] ?? type;
	}
	return (issue) => {
		switch (issue.code) {
			case "invalid_type": return `Invalid input: expected ${getTypeName(issue.expected)}, received ${getTypeName(parsedType(issue.input), issue.input)}`;
			case "invalid_value":
				if (issue.values.length === 1) return `Invalid input: expected ${stringifyPrimitive(issue.values[0])}`;
				return `Invalid option: expected one of ${joinValues(issue.values, "|")}`;
			case "too_big": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? "<=" : "<";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too big: expected ${issue.origin ?? "value"} to have ${adj}${issue.maximum.toString()} ${sizing.unit ?? "elements"}`;
				return `Too big: expected ${issue.origin ?? "value"} to be ${adj}${issue.maximum.toString()}`;
			}
			case "too_small": {
				const adj = issue.exact ? "exactly " : issue.inclusive ? ">=" : ">";
				const sizing = getSizing(issue.origin);
				if (sizing) return `Too small: expected ${issue.origin} to have ${adj}${issue.minimum.toString()} ${sizing.unit}`;
				return `Too small: expected ${issue.origin} to be ${adj}${issue.minimum.toString()}`;
			}
			case "invalid_format": {
				const _issue = issue;
				if (_issue.format === "starts_with") return `Invalid string: must start with "${_issue.prefix}"`;
				if (_issue.format === "ends_with") return `Invalid string: must end with "${_issue.suffix}"`;
				if (_issue.format === "includes") return `Invalid string: must include "${_issue.includes}"`;
				if (_issue.format === "regex") return `Invalid string: must match pattern ${_issue.pattern}`;
				return `Invalid ${FormatDictionary[_issue.format] ?? issue.format}`;
			}
			case "not_multiple_of": return `Invalid number: must be a multiple of ${issue.divisor}`;
			case "unrecognized_keys": return `Unrecognized key${issue.keys.length > 1 ? "s" : ""}: ${joinValues(issue.keys, ", ")}`;
			case "invalid_key": return `Invalid key in ${issue.origin}`;
			case "invalid_union":
				if (issue.options && Array.isArray(issue.options) && issue.options.length > 0) return `Invalid discriminator value. Expected ${issue.options.map((o) => `'${o}'`).join(" | ")}`;
				if (issue.inclusive === false) return "Invalid input: more than one option matched";
				return "Invalid input";
			case "invalid_element": return `Invalid value in ${issue.origin}`;
			default: return `Invalid input`;
		}
	};
};
function en_default() {
	return { localeError: error() };
}
// node_modules/zod/v4/core/registries.js
var _a;
var $ZodRegistry = class {
	constructor() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
	}
	add(schema, ..._meta) {
		const meta = _meta[0];
		this._map.set(schema, meta);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.set(meta.id, schema);
		return this;
	}
	clear() {
		this._map = /* @__PURE__ */ new WeakMap();
		this._idmap = /* @__PURE__ */ new Map();
		return this;
	}
	remove(schema) {
		const meta = this._map.get(schema);
		if (meta && typeof meta === "object" && "id" in meta) this._idmap.delete(meta.id);
		this._map.delete(schema);
		return this;
	}
	get(schema) {
		const p = schema._zod.parent;
		if (p) {
			const pm = { ...this.get(p) ?? {} };
			delete pm.id;
			const f = {
				...pm,
				...this._map.get(schema)
			};
			return Object.keys(f).length ? f : void 0;
		}
		return this._map.get(schema);
	}
	has(schema) {
		return this._map.has(schema);
	}
};
function registry() {
	return new $ZodRegistry();
}
(_a = globalThis).__zod_globalRegistry ?? (_a.__zod_globalRegistry = registry());
var globalRegistry = globalThis.__zod_globalRegistry;
// node_modules/zod/v4/core/api.js
function snapshotChecks(def) {
	if (def.checks) def.checks = [...def.checks];
	return def;
}
// @__NO_SIDE_EFFECTS__
function _string(Class, params) {
	return new Class(snapshotChecks({
		type: "string",
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _email(Class, params) {
	return new Class({
		type: "string",
		format: "email",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _guid(Class, params) {
	return new Class({
		type: "string",
		format: "guid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuid(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv4(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v4",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv6(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v6",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uuidv7(Class, params) {
	return new Class({
		type: "string",
		format: "uuid",
		check: "string_format",
		abort: false,
		version: "v7",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _url(Class, params) {
	return new Class({
		type: "string",
		format: "url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _emoji(Class, params) {
	return new Class({
		type: "string",
		format: "emoji",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _nanoid(Class, params) {
	return new Class({
		type: "string",
		format: "nanoid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link _cuid2} instead.
* See https://github.com/paralleldrive/cuid.
*/
// @__NO_SIDE_EFFECTS__
function _cuid(Class, params) {
	return new Class({
		type: "string",
		format: "cuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cuid2(Class, params) {
	return new Class({
		type: "string",
		format: "cuid2",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ulid(Class, params) {
	return new Class({
		type: "string",
		format: "ulid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _xid(Class, params) {
	return new Class({
		type: "string",
		format: "xid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ksuid(Class, params) {
	return new Class({
		type: "string",
		format: "ksuid",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv4(Class, params) {
	return new Class({
		type: "string",
		format: "ipv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _ipv6(Class, params) {
	return new Class({
		type: "string",
		format: "ipv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv4(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv4",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _cidrv6(Class, params) {
	return new Class({
		type: "string",
		format: "cidrv6",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64(Class, params) {
	return new Class({
		type: "string",
		format: "base64",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _base64url(Class, params) {
	return new Class({
		type: "string",
		format: "base64url",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _e164(Class, params) {
	return new Class({
		type: "string",
		format: "e164",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _jwt(Class, params) {
	return new Class({
		type: "string",
		format: "jwt",
		check: "string_format",
		abort: false,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDateTime(Class, params) {
	return new Class({
		type: "string",
		format: "datetime",
		check: "string_format",
		offset: false,
		local: false,
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDate(Class, params) {
	return new Class({
		type: "string",
		format: "date",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoTime(Class, params) {
	return new Class({
		type: "string",
		format: "time",
		check: "string_format",
		precision: null,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _isoDuration(Class, params) {
	return new Class({
		type: "string",
		format: "duration",
		check: "string_format",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _number(Class, params) {
	return new Class(snapshotChecks({
		type: "number",
		checks: [],
		...normalizeParams(params)
	}));
}
// @__NO_SIDE_EFFECTS__
function _int(Class, params) {
	return new Class({
		type: "number",
		check: "number_format",
		abort: false,
		format: "safeint",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _boolean(Class, params) {
	return new Class({
		type: "boolean",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _unknown(Class) {
	return new Class({ type: "unknown" });
}
// @__NO_SIDE_EFFECTS__
function _never(Class, params) {
	return new Class({
		type: "never",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _lt(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _lte(value, params) {
	return new $ZodCheckLessThan({
		check: "less_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _gt(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: false
	});
}
// @__NO_SIDE_EFFECTS__
function _gte(value, params) {
	return new $ZodCheckGreaterThan({
		check: "greater_than",
		...normalizeParams(params),
		value,
		inclusive: true
	});
}
// @__NO_SIDE_EFFECTS__
function _multipleOf(value, params) {
	return new $ZodCheckMultipleOf({
		check: "multiple_of",
		...normalizeParams(params),
		value
	});
}
// @__NO_SIDE_EFFECTS__
function _maxLength(maximum, params) {
	return new $ZodCheckMaxLength({
		check: "max_length",
		...normalizeParams(params),
		maximum
	});
}
// @__NO_SIDE_EFFECTS__
function _minLength(minimum, params) {
	return new $ZodCheckMinLength({
		check: "min_length",
		...normalizeParams(params),
		minimum
	});
}
// @__NO_SIDE_EFFECTS__
function _length(length, params) {
	return new $ZodCheckLengthEquals({
		check: "length_equals",
		...normalizeParams(params),
		length
	});
}
// @__NO_SIDE_EFFECTS__
function _regex(pattern, params) {
	return new $ZodCheckRegex({
		check: "string_format",
		format: "regex",
		...normalizeParams(params),
		pattern
	});
}
// @__NO_SIDE_EFFECTS__
function _lowercase(params) {
	return new $ZodCheckLowerCase({
		check: "string_format",
		format: "lowercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _uppercase(params) {
	return new $ZodCheckUpperCase({
		check: "string_format",
		format: "uppercase",
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _includes(includes, params) {
	return new $ZodCheckIncludes({
		check: "string_format",
		format: "includes",
		...normalizeParams(params),
		includes
	});
}
// @__NO_SIDE_EFFECTS__
function _startsWith(prefix, params) {
	return new $ZodCheckStartsWith({
		check: "string_format",
		format: "starts_with",
		...normalizeParams(params),
		prefix
	});
}
// @__NO_SIDE_EFFECTS__
function _endsWith(suffix, params) {
	return new $ZodCheckEndsWith({
		check: "string_format",
		format: "ends_with",
		...normalizeParams(params),
		suffix
	});
}
// @__NO_SIDE_EFFECTS__
function _overwrite(tx) {
	return new $ZodCheckOverwrite({
		check: "overwrite",
		tx
	});
}
// @__NO_SIDE_EFFECTS__
function _normalize(form) {
	return /* @__PURE__ */ _overwrite((input) => input.normalize(form));
}
// @__NO_SIDE_EFFECTS__
function _trim() {
	return /* @__PURE__ */ _overwrite((input) => input.trim());
}
// @__NO_SIDE_EFFECTS__
function _toLowerCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toLowerCase());
}
// @__NO_SIDE_EFFECTS__
function _toUpperCase() {
	return /* @__PURE__ */ _overwrite((input) => input.toUpperCase());
}
// @__NO_SIDE_EFFECTS__
function _slugify() {
	return /* @__PURE__ */ _overwrite((input) => slugify(input));
}
// @__NO_SIDE_EFFECTS__
function _array(Class, element, params) {
	return new Class({
		type: "array",
		element,
		...normalizeParams(params)
	});
}
// @__NO_SIDE_EFFECTS__
function _refine(Class, fn, _params) {
	return new Class({
		type: "custom",
		check: "custom",
		fn,
		...normalizeParams(_params)
	});
}
// @__NO_SIDE_EFFECTS__
function _superRefine(fn, params) {
	const ch = /* @__PURE__ */ _check((payload) => {
		payload.addIssue = (issue$2) => {
			if (typeof issue$2 === "string") payload.issues.push(issue(issue$2, payload.value, ch._zod.def));
			else {
				const _issue = issue$2;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = ch);
				_issue.continue ?? (_issue.continue = !ch._zod.def.abort);
				payload.issues.push(issue(_issue));
			}
		};
		return fn(payload.value, payload);
	}, params);
	return ch;
}
// @__NO_SIDE_EFFECTS__
function _check(fn, params) {
	const ch = new $ZodCheck({
		check: "custom",
		...normalizeParams(params)
	});
	ch._zod.check = fn;
	return ch;
}
// node_modules/zod/v4/core/to-json-schema.js
function assignProps(target, ...sources) {
	for (const source of sources) for (const key of Reflect.ownKeys(source)) if (Object.prototype.propertyIsEnumerable.call(source, key)) assignProp(target, key, source[key]);
	return target;
}
function initializeContext(params) {
	let target = params?.target ?? "draft-2020-12";
	if (target === "draft-4") target = "draft-04";
	if (target === "draft-7") target = "draft-07";
	return {
		processors: params.processors ?? {},
		metadataRegistry: params?.metadata ?? globalRegistry,
		target,
		unrepresentable: params?.unrepresentable ?? "throw",
		override: params?.override ?? (() => {}),
		io: params?.io ?? "output",
		counter: 0,
		seen: /* @__PURE__ */ new Map(),
		sharedDefsExtractedFor: void 0,
		sharedEmitDoneFor: void 0,
		cycles: params?.cycles ?? "ref",
		reused: params?.reused ?? "inline",
		intersections: [],
		deferred: [],
		external: params?.external ?? void 0
	};
}
/**
* Applies the `unrepresentable` setting at a site that has no JSON Schema equivalent. Throws
* `message` unless the setting (or the handler's return value) says otherwise. Returns `true` if a
* custom JSON Schema was written into `json`, in which case the caller must not write its own.
*/
function handleUnrepresentable(schema, ctx, json, params, message) {
	const result = typeof ctx.unrepresentable === "function" ? ctx.unrepresentable({
		zodSchema: schema,
		path: params.path,
		message
	}) : ctx.unrepresentable;
	if (result === "any") return false;
	if (result === void 0 || result === "throw") throw new Error(message);
	Object.assign(json, result);
	return true;
}
function processSchema(schema, ctx, _params = {
	path: [],
	schemaPath: []
}) {
	var _a;
	const def = schema._zod.def;
	const seen = ctx.seen.get(schema);
	if (seen) {
		seen.count++;
		if (_params.schemaPath.includes(schema)) seen.cycle = _params.path;
		return seen.schema;
	}
	const result = {
		schema: {},
		count: 1,
		cycle: void 0,
		path: _params.path
	};
	ctx.seen.set(schema, result);
	ctx.sharedDefsExtractedFor = void 0;
	ctx.sharedEmitDoneFor = void 0;
	const overrideSchema = schema._zod.toJSONSchema?.();
	if (overrideSchema) result.schema = overrideSchema;
	else {
		const params = {
			..._params,
			schemaPath: [..._params.schemaPath, schema],
			path: _params.path
		};
		if (schema._zod.processJSONSchema) schema._zod.processJSONSchema(ctx, result.schema, params);
		else {
			const _json = result.schema;
			const processor = ctx.processors[def.type];
			if (!processor) throw new Error(`[toJSONSchema]: Non-representable type encountered: ${def.type}`);
			processor(schema, ctx, _json, params);
		}
		const parent = schema._zod.parent;
		if (parent) {
			if (!result.ref) result.ref = parent;
			processSchema(parent, ctx, params);
			ctx.seen.get(parent).isParent = true;
		}
	}
	const meta = ctx.metadataRegistry.get(schema);
	if (meta) assignProps(result.schema, meta);
	if (ctx.io === "input" && isTransforming(schema)) {
		delete result.schema.examples;
		delete result.schema.default;
	}
	if (ctx.io === "input" && "_prefault" in result.schema) (_a = result.schema).default ?? (_a.default = result.schema._prefault);
	delete result.schema._prefault;
	return ctx.seen.get(schema).schema;
}
function encodeJSONPointerSegment(segment) {
	return segment.replace(/~/g, "~0").replace(/\//g, "~1");
}
function extractDefs(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	if (ctx.external && ctx.sharedDefsExtractedFor === ctx.external) return;
	const idToSchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.entries()) {
		const id = ctx.metadataRegistry.get(entry[0])?.id;
		if (id) {
			const existing = idToSchema.get(id);
			if (existing && existing !== entry[0]) throw new Error(`Duplicate schema id "${id}" detected during JSON Schema conversion. Two different schemas cannot share the same id when converted together.`);
			idToSchema.set(id, entry[0]);
		}
	}
	const makeURI = (entry) => {
		const defsSegment = ctx.target === "draft-2020-12" ? "$defs" : "definitions";
		if (ctx.external) {
			const externalId = ctx.external.registry.get(entry[0])?.id;
			const uriGenerator = ctx.external.uri ?? ((id) => id);
			if (externalId) return { ref: uriGenerator(externalId) };
			const id = entry[1].defId ?? entry[1].schema.id ?? `schema${ctx.counter++}`;
			entry[1].defId = id;
			return {
				defId: id,
				ref: `${uriGenerator("__shared")}#/${defsSegment}/${encodeJSONPointerSegment(id)}`
			};
		}
		const uriPrefix = `#`;
		const defUriPrefix = `${uriPrefix}/${defsSegment}/`;
		if (entry[1] === root && !entry[1].schema.id) return { ref: uriPrefix };
		const defId = entry[1].schema.id ?? `__schema${ctx.counter++}`;
		return {
			defId,
			ref: defUriPrefix + encodeJSONPointerSegment(defId)
		};
	};
	const extractToDef = (entry) => {
		if (entry[1].schema.$ref) return;
		const seen = entry[1];
		const { ref, defId } = makeURI(entry);
		seen.def = { ...seen.schema };
		if (defId) seen.defId = defId;
		const schema = seen.schema;
		for (const key in schema) delete schema[key];
		schema.$ref = ref;
	};
	if (ctx.cycles === "throw") for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.cycle) throw new Error(`Cycle detected: #/${seen.cycle?.join("/")}/<root>

Set the \`cycles\` parameter to \`"ref"\` to resolve cyclical schemas with defs.`);
	}
	for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (schema === entry[0]) {
			extractToDef(entry);
			continue;
		}
		if (ctx.external) {
			const ext = ctx.external.registry.get(entry[0])?.id;
			if (schema !== entry[0] && ext) {
				extractToDef(entry);
				continue;
			}
		}
		if (ctx.metadataRegistry.get(entry[0])?.id) {
			extractToDef(entry);
			continue;
		}
		if (seen.cycle) {
			extractToDef(entry);
			continue;
		}
		if (seen.count > 1) {
			if (ctx.reused === "ref") extractToDef(entry);
		}
	}
	if (ctx.external) ctx.sharedDefsExtractedFor = ctx.external;
}
/** Rewrites `anyOf: [{type: "a"}, {type: "b"}]` to `type: ["a", "b"]`, which every JSON Schema draft treats as equivalent and most consumers render far better for the nullable case. Only branches that are a bare type assertion qualify — anything carrying a constraint, `$ref`, `const` or metadata is left alone. Runs after `flattenRef`, so a branch an override decorated or `$defs` extraction turned into a `$ref` is no longer bare and correctly stays in `anyOf`. `oneOf` is excluded: `integer` and `number` overlap, so "exactly one" and "at least one" are not the same there. OpenAPI 3.0 is excluded: its `type` must be a single string. */
function compactTypeUnion(schema) {
	const options = schema.anyOf;
	if (!Array.isArray(options) || options.length === 0 || schema.type !== void 0) return;
	const types = [];
	for (const option of options) {
		if (!option || typeof option !== "object") return;
		compactTypeUnion(option);
		const keys = Object.keys(option);
		if (keys.length !== 1 || keys[0] !== "type") return;
		const type = option.type;
		for (const member of Array.isArray(type) ? type : [type]) {
			if (typeof member !== "string") return;
			if (!types.includes(member)) types.push(member);
		}
	}
	delete schema.anyOf;
	schema.type = types.length === 1 ? types[0] : types;
}
/** Keywords `foldIntersection` knows how to combine. Anything else — `$ref`, `patternProperties`,
* an annotation like `description` — makes a member unfoldable, so a constraint this does not
* understand leaves the `allOf` alone instead of being silently dropped or misattributed. */
var FOLDABLE_KEYS = /* @__PURE__ */ new Set([
	"type",
	"properties",
	"required",
	"additionalProperties"
]);
var UNION_KEYS = ["oneOf", "anyOf"];
/** A member's constraint on a key it does not declare itself. A `catchall` states one; `false`, an absent `additionalProperties`, and the empty schema a loose object emits state nothing. */
function undeclaredConstraint(member) {
	const extra = member.additionalProperties;
	if (extra === void 0 || extra === false || typeof extra !== "object" || extra === null) return null;
	return Object.keys(extra).length ? extra : null;
}
/** Combines object members into the single object they describe together, or returns `null` if any of them carries a keyword outside {@link FOLDABLE_KEYS}. */
function foldObjects(members) {
	const objects = [];
	for (const member of members) {
		if (typeof member !== "object" || member.type !== "object") return null;
		for (const key in member) if (!FOLDABLE_KEYS.has(key)) return null;
		objects.push(member);
	}
	const properties = {};
	const required = /* @__PURE__ */ new Set();
	for (const object of objects) {
		for (const key in object.properties) {
			if (Object.prototype.hasOwnProperty.call(properties, key)) continue;
			const parts = [];
			for (const other of objects) {
				const part = other.properties?.[key] ?? undeclaredConstraint(other);
				if (part === null || part === void 0) continue;
				if (!parts.some((seen) => JSON.stringify(seen) === JSON.stringify(part))) parts.push(part);
			}
			assignProp(properties, key, parts.length === 1 ? parts[0] : foldObjects(parts) ?? { allOf: parts });
		}
		for (const key of object.required ?? []) required.add(key);
	}
	const folded = {
		type: "object",
		properties
	};
	if (required.size) folded.required = [...required];
	if (objects.every((object) => object.additionalProperties === false)) folded.additionalProperties = false;
	else {
		const constraints = [];
		for (const object of objects) {
			const constraint = undeclaredConstraint(object);
			if (constraint && !constraints.some((seen) => JSON.stringify(seen) === JSON.stringify(constraint))) constraints.push(constraint);
		}
		if (constraints.length === 1) folded.additionalProperties = constraints[0];
		else if (constraints.length > 1) folded.additionalProperties = { allOf: constraints };
	}
	return folded;
}
/** `additionalProperties` in an `allOf` member sees only that member's own `properties`, so two
* closed object members reject each other's keys and the schema validates nothing. Zod's parser
* pools the key sets instead — `handleIntersectionResults` reports a key as unrecognized only when
* *every* side rejects it — so the emitted schema has to pool them too, and folding the members
* into one object is the encoding that says so on every target.
*
* This runs from `finalize`, after `extractDefs`, which is what keeps it clear of the `$ref`
* machinery: a member extracted into `$defs` is already a `$ref` by now and declines to fold, so it
* keeps its reference and its own closedness rather than being inlined as a stale copy. */
function foldIntersection(json) {
	const allOf = json.allOf;
	if (!Array.isArray(allOf) || allOf.length < 2) return;
	for (const key of FOLDABLE_KEYS) if (key in json) return;
	const unions = allOf.filter((m) => UNION_KEYS.some((k) => Array.isArray(m[k])));
	let folded = null;
	if (!unions.length) folded = foldObjects(allOf);
	else {
		const union = unions[0];
		const keyword = UNION_KEYS.find((k) => Array.isArray(union[k]));
		if (Object.keys(union).length !== 1) return;
		const rest = allOf.filter((m) => m !== union);
		const branches = union[keyword].map((branch) => foldObjects([...rest, branch]));
		if (branches.some((b) => !b)) return;
		folded = { [keyword]: branches };
	}
	if (!folded) return;
	delete json.allOf;
	assignProps(json, folded);
}
function finalize(ctx, schema) {
	const root = ctx.seen.get(schema);
	if (!root) throw new Error("Unprocessed schema. This is a bug in Zod.");
	const flattenRef = (zodSchema) => {
		const seen = ctx.seen.get(zodSchema);
		if (seen.ref === null) return;
		const schema = seen.def ?? seen.schema;
		const _cached = { ...schema };
		const ref = seen.ref;
		seen.ref = null;
		if (ref) {
			flattenRef(ref);
			const refSeen = ctx.seen.get(ref);
			const refSchema = refSeen.schema;
			if (refSchema.$ref && (ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0")) {
				schema.allOf = schema.allOf ?? [];
				schema.allOf.push(refSchema);
			} else assignProps(schema, refSchema);
			assignProps(schema, _cached);
			if (zodSchema._zod.parent === ref) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (!(key in _cached)) delete schema[key];
			}
			if (refSchema.$ref && refSeen.def) for (const key in schema) {
				if (key === "$ref" || key === "allOf") continue;
				if (key in refSeen.def && JSON.stringify(schema[key]) === JSON.stringify(refSeen.def[key])) delete schema[key];
			}
		}
		const parent = zodSchema._zod.parent;
		if (parent && parent !== ref) {
			flattenRef(parent);
			const parentSeen = ctx.seen.get(parent);
			if (parentSeen?.schema.$ref) {
				schema.$ref = parentSeen.schema.$ref;
				if (parentSeen.def) for (const key in schema) {
					if (key === "$ref" || key === "allOf") continue;
					if (key in parentSeen.def && JSON.stringify(schema[key]) === JSON.stringify(parentSeen.def[key])) delete schema[key];
				}
			}
		}
		ctx.override({
			zodSchema,
			jsonSchema: schema,
			path: seen.path ?? []
		});
	};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) {
		for (const entry of [...ctx.seen.entries()].reverse()) flattenRef(entry[0]);
		if (ctx.target !== "openapi-3.0") for (const entry of ctx.seen.entries()) compactTypeUnion(entry[1].def ?? entry[1].schema);
		for (const rewrite of ctx.deferred) rewrite();
		if (ctx.intersections.length) {
			const carriers = /* @__PURE__ */ new Map();
			for (const seen of ctx.seen.values()) for (const json of [seen.schema, seen.def]) {
				const allOf = json?.allOf;
				if (!Array.isArray(allOf)) continue;
				const existing = carriers.get(allOf);
				if (existing) existing.push(json);
				else carriers.set(allOf, [json]);
			}
			for (const allOf of ctx.intersections) for (const json of carriers.get(allOf) ?? []) foldIntersection(json);
		}
	}
	const result = {};
	if (ctx.target === "draft-2020-12") result.$schema = "https://json-schema.org/draft/2020-12/schema";
	else if (ctx.target === "draft-07") result.$schema = "http://json-schema.org/draft-07/schema#";
	else if (ctx.target === "draft-04") result.$schema = "http://json-schema.org/draft-04/schema#";
	else if (ctx.target === "openapi-3.0") {}
	if (ctx.external?.uri) {
		const id = ctx.external.registry.get(schema)?.id;
		if (!id) throw new Error("Schema is missing an `id` property");
		result.$id = ctx.external.uri(id);
	}
	assignProps(result, root.defId ? root.schema : root.def ?? root.schema);
	const rootMetaId = ctx.metadataRegistry.get(schema)?.id;
	if (rootMetaId !== void 0 && result.id === rootMetaId) delete result.id;
	const defs = ctx.external?.defs ?? {};
	if (!ctx.external || ctx.sharedEmitDoneFor !== ctx.external) for (const entry of ctx.seen.entries()) {
		const seen = entry[1];
		if (seen.def && seen.defId) {
			if (seen.def.id === seen.defId) delete seen.def.id;
			assignProp(defs, seen.defId, seen.def);
		}
	}
	if (ctx.external) ctx.sharedEmitDoneFor = ctx.external;
	if (ctx.external) {} else if (Object.keys(defs).length > 0) {
		if (ctx.target === "draft-2020-12") result.$defs = defs;
		else result.definitions = defs;
	}
	try {
		const finalized = JSON.parse(JSON.stringify(result));
		Object.defineProperty(finalized, "~standard", {
			value: {
				...schema["~standard"],
				jsonSchema: {
					input: createStandardJSONSchemaMethod(schema, "input", ctx.processors),
					output: createStandardJSONSchemaMethod(schema, "output", ctx.processors)
				}
			},
			enumerable: false,
			writable: false
		});
		return finalized;
	} catch (_err) {
		throw new Error("Error converting schema to JSON.");
	}
}
function isTransforming(_schema, _ctx) {
	const ctx = _ctx ?? { seen: /* @__PURE__ */ new Set() };
	if (ctx.seen.has(_schema)) return false;
	ctx.seen.add(_schema);
	const def = _schema._zod.def;
	if (def.type === "transform") return true;
	if (def.type === "array") return isTransforming(def.element, ctx);
	if (def.type === "set") return isTransforming(def.valueType, ctx);
	if (def.type === "lazy") return isTransforming(def.getter(), ctx);
	if (def.type === "promise" || def.type === "optional" || def.type === "nonoptional" || def.type === "nullable" || def.type === "readonly" || def.type === "default" || def.type === "prefault" || def.type === "catch") return isTransforming(def.innerType, ctx);
	if (def.type === "intersection") return isTransforming(def.left, ctx) || isTransforming(def.right, ctx);
	if (def.type === "record" || def.type === "map") return isTransforming(def.keyType, ctx) || isTransforming(def.valueType, ctx);
	if (def.type === "pipe") {
		if (_schema._zod.traits.has("$ZodCodec")) return true;
		return isTransforming(def.in, ctx) || isTransforming(def.out, ctx);
	}
	if (def.type === "object") {
		for (const key in def.shape) if (isTransforming(def.shape[key], ctx)) return true;
		return false;
	}
	if (def.type === "union") {
		for (const option of def.options) if (isTransforming(option, ctx)) return true;
		return false;
	}
	if (def.type === "tuple") {
		for (const item of def.items) if (isTransforming(item, ctx)) return true;
		if (def.rest && isTransforming(def.rest, ctx)) return true;
		return false;
	}
	return false;
}
/**
* Creates a toJSONSchema method for a schema instance.
* This encapsulates the logic of initializing context, processing, extracting defs, and finalizing.
*/
var createToJSONSchemaMethod = (schema, processors = {}) => (params) => {
	const ctx = initializeContext({
		...params,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
var createStandardJSONSchemaMethod = (schema, io, processors = {}) => (params) => {
	const { libraryOptions, target } = params ?? {};
	const ctx = initializeContext({
		...libraryOptions ?? {},
		target,
		io,
		processors
	});
	processSchema(schema, ctx);
	extractDefs(ctx, schema);
	return finalize(ctx, schema);
};
// node_modules/zod/v4/core/json-schema-processors.js
var narrowMin = (agg, key, value) => {
	if (agg[key] === void 0 || value > agg[key]) agg[key] = value;
};
var narrowMax = (agg, key, value) => {
	if (agg[key] === void 0 || value < agg[key]) agg[key] = value;
};
var narrowBoth = (agg, value) => {
	narrowMin(agg, "minimum", value);
	narrowMax(agg, "maximum", value);
};
var addDivisor = (agg, value) => {
	agg.multipleOf ?? (agg.multipleOf = []);
	if (!agg.multipleOf.includes(value)) agg.multipleOf.push(value);
};
var addPattern = (agg, pattern) => {
	agg.patterns ?? (agg.patterns = /* @__PURE__ */ new Set());
	agg.patterns.add(pattern);
};
var intersectMime = (agg, mime) => {
	agg.mime = agg.mime ? agg.mime.filter((m) => mime.includes(m)) : [...mime];
};
var setFormat = (agg, format) => {
	agg.format = format;
	if (format.includes("int")) agg.isInt = true;
};
var minContributor = (agg, def) => narrowMin(agg, "minimum", def.minimum);
var maxContributor = (agg, def) => narrowMax(agg, "maximum", def.maximum);
var formatContributor = (ranges) => (agg, def) => {
	setFormat(agg, def.format);
	const [minimum, maximum] = ranges[def.format];
	narrowMin(agg, "minimum", minimum);
	narrowMax(agg, "maximum", maximum);
};
var contributors = {
	greater_than: (agg, def) => narrowMin(agg, def.inclusive ? "minimum" : "exclusiveMinimum", def.value),
	less_than: (agg, def) => narrowMax(agg, def.inclusive ? "maximum" : "exclusiveMaximum", def.value),
	multiple_of: (agg, def) => addDivisor(agg, def.value),
	number_format: formatContributor(NUMBER_FORMAT_RANGES),
	bigint_format: formatContributor(BIGINT_FORMAT_RANGES),
	min_length: minContributor,
	max_length: maxContributor,
	length_equals: (agg, def) => narrowBoth(agg, def.length),
	min_size: minContributor,
	max_size: maxContributor,
	size_equals: (agg, def) => narrowBoth(agg, def.size),
	string_format: (agg, def) => {
		setFormat(agg, def.format);
		if (def.pattern) addPattern(agg, def.pattern);
		if (def.format === "base64" || def.format === "base64url") agg.contentEncoding = def.format;
		if (def.local || def.precision === -1) agg.laxFormat = true;
	},
	mime_type: (agg, def) => intersectMime(agg, def.mime)
};
function aggregateChecks(schema) {
	const agg = {};
	const def = schema._zod.def;
	const list = schema._zod.traits.has("$ZodCheck") ? [schema, ...def.checks ?? []] : def.checks ?? [];
	for (const ch of list) contributors[ch._zod.def.check]?.(agg, ch._zod.def);
	const bag = schema._zod.bag;
	if (bag.minimum !== void 0) narrowMin(agg, "minimum", bag.minimum);
	if (bag.exclusiveMinimum !== void 0) narrowMin(agg, "exclusiveMinimum", bag.exclusiveMinimum);
	if (bag.maximum !== void 0) narrowMax(agg, "maximum", bag.maximum);
	if (bag.exclusiveMaximum !== void 0) narrowMax(agg, "exclusiveMaximum", bag.exclusiveMaximum);
	if (bag.multipleOf !== void 0) addDivisor(agg, bag.multipleOf);
	if (bag.format !== void 0) {
		agg.format ?? (agg.format = bag.format);
		if (bag.format.includes("int")) agg.isInt = true;
	}
	if (bag.mime) intersectMime(agg, bag.mime);
	for (const pattern of bag.patterns ?? []) addPattern(agg, pattern);
	return agg;
}
var formatMap = {
	guid: "uuid",
	url: "uri",
	datetime: "date-time",
	json_string: "json-string",
	regex: ""
};
var exactPatterns = /* @__PURE__ */ new Map([[base64Charset, base64], [base64urlCharset, base64url]]);
var exactPattern = (p) => exactPatterns.get(p) ?? p;
var stringProcessor = (schema, ctx, _json, _params) => {
	const json = _json;
	json.type = "string";
	const { minimum, maximum, format, patterns, contentEncoding, laxFormat } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minLength = minimum;
	if (typeof maximum === "number") json.maxLength = maximum;
	if (format) {
		json.format = formatMap[format] ?? format;
		if (json.format === "") delete json.format;
		if (format === "time" || laxFormat) delete json.format;
	}
	if (contentEncoding) json.contentEncoding = contentEncoding;
	if (patterns && patterns.size > 0) {
		const patternList = [...patterns].map(exactPattern);
		if (patternList.length === 1) json.pattern = patternList[0].source;
		else if (patternList.length > 1) json.allOf = [...patternList.map((regex) => ({
			...ctx.target === "draft-07" || ctx.target === "draft-04" || ctx.target === "openapi-3.0" ? { type: "string" } : {},
			pattern: regex.source
		}))];
	}
};
var numberProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const { minimum, maximum, multipleOf, exclusiveMaximum, exclusiveMinimum, isInt } = aggregateChecks(schema);
	json.type = isInt ? "integer" : "number";
	const exMin = typeof exclusiveMinimum === "number" && exclusiveMinimum >= (minimum ?? Number.NEGATIVE_INFINITY);
	const exMax = typeof exclusiveMaximum === "number" && exclusiveMaximum <= (maximum ?? Number.POSITIVE_INFINITY);
	const legacy = ctx.target === "draft-04" || ctx.target === "openapi-3.0";
	if (exMin) {
		if (legacy) {
			json.minimum = exclusiveMinimum;
			json.exclusiveMinimum = true;
		} else json.exclusiveMinimum = exclusiveMinimum;
	} else if (typeof minimum === "number") json.minimum = minimum;
	if (exMax) {
		if (legacy) {
			json.maximum = exclusiveMaximum;
			json.exclusiveMaximum = true;
		} else json.exclusiveMaximum = exclusiveMaximum;
	} else if (typeof maximum === "number") json.maximum = maximum;
	if (multipleOf) {
		const divisors = /* @__PURE__ */ new Set();
		for (const divisor of multipleOf) if (Number.isFinite(divisor) && divisor !== 0) divisors.add(Math.abs(divisor));
		else handleUnrepresentable(schema, ctx, json, params, `A multipleOf divisor of ${divisor} cannot be represented in JSON Schema`);
		const [first, ...rest] = divisors;
		if (first !== void 0) json.multipleOf = first;
		if (rest.length) json.allOf = [...json.allOf ?? [], ...rest.map((m) => ({ multipleOf: m }))];
	}
};
var booleanProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
var bigintProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "BigInt cannot be represented in JSON Schema");
};
var symbolProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Symbols cannot be represented in JSON Schema");
};
var nullProcessor = (_schema, ctx, json, _params) => {
	if (ctx.target === "openapi-3.0") {
		json.type = "string";
		json.nullable = true;
		json.enum = [null];
	} else json.type = "null";
};
var undefinedProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Undefined cannot be represented in JSON Schema");
};
var voidProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Void cannot be represented in JSON Schema");
};
var neverProcessor = (_schema, _ctx, json, _params) => {
	json.not = {};
};
var anyProcessor = (_schema, _ctx, _json, _params) => {};
var unknownProcessor = (_schema, _ctx, _json, _params) => {};
var dateProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Date cannot be represented in JSON Schema");
};
var enumProcessor = (schema, _ctx, json, _params) => {
	const def = schema._zod.def;
	const values = getEnumValues(def.entries);
	if (values.length === 0) {
		json.not = {};
		return;
	}
	if (values.every((v) => typeof v === "number")) json.type = "number";
	if (values.every((v) => typeof v === "string")) json.type = "string";
	json.enum = values;
};
var literalProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	if (def.values.length === 0) {
		json.not = {};
		return;
	}
	const vals = [];
	for (const val of def.values) if (val === void 0) {
		if (handleUnrepresentable(schema, ctx, json, params, "Literal `undefined` cannot be represented in JSON Schema")) return;
	} else if (typeof val === "bigint") {
		if (handleUnrepresentable(schema, ctx, json, params, "BigInt literals cannot be represented in JSON Schema")) return;
		vals.push(Number(val));
	} else vals.push(val);
	if (vals.length === 0) {} else if (vals.length === 1) {
		const val = vals[0];
		json.type = val === null ? "null" : typeof val;
		if (ctx.target === "draft-04" || ctx.target === "openapi-3.0") json.enum = [val];
		else json.const = val;
	} else {
		if (vals.every((v) => typeof v === "number")) json.type = "number";
		if (vals.every((v) => typeof v === "string")) json.type = "string";
		if (vals.every((v) => typeof v === "boolean")) json.type = "boolean";
		if (vals.every((v) => v === null)) json.type = "null";
		json.enum = vals;
	}
};
var nanProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "NaN cannot be represented in JSON Schema");
};
var templateLiteralProcessor = (schema, _ctx, json, _params) => {
	const _json = json;
	const pattern = schema._zod.pattern;
	if (!pattern) throw new Error("Pattern not found in template literal");
	_json.type = "string";
	_json.pattern = pattern.source;
};
var fileProcessor = (schema, _ctx, json, _params) => {
	const _json = json;
	_json.type = "string";
	_json.format = "binary";
	_json.contentEncoding = "binary";
	const { minimum, maximum, mime } = aggregateChecks(schema);
	if (minimum !== void 0) _json.minLength = minimum;
	if (maximum !== void 0) _json.maxLength = maximum;
	if (!mime) return;
	if (mime.length === 0) _json.not = {};
	else if (mime.length === 1) _json.contentMediaType = mime[0];
	else _json.anyOf = mime.map((m) => ({ contentMediaType: m }));
};
var successProcessor = (_schema, _ctx, json, _params) => {
	json.type = "boolean";
};
var customProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Custom types cannot be represented in JSON Schema");
};
var functionProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Function types cannot be represented in JSON Schema");
};
var transformProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Transforms cannot be represented in JSON Schema");
};
var mapProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Map cannot be represented in JSON Schema");
};
var setProcessor = (schema, ctx, json, params) => {
	handleUnrepresentable(schema, ctx, json, params, "Set cannot be represented in JSON Schema");
};
var arrayProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
	json.type = "array";
	json.items = processSchema(def.element, ctx, {
		...params,
		path: [...params.path, "items"]
	});
};
function inputOptin(schema) {
	const def = schema._zod.def;
	if (def.type === "pipe" && def.in._zod.traits.has("$ZodTransform")) return inputOptin(def.out);
	if (def.type === "catch") return inputOptin(def.innerType);
	return schema._zod.optin;
}
var objectProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	const shape = def.shape;
	if (Object.getOwnPropertySymbols(shape).length && handleUnrepresentable(schema, ctx, json, params, "Symbol keys cannot be represented in JSON Schema")) return;
	json.type = "object";
	json.properties = {};
	for (const key in shape) assignProp(json.properties, key, processSchema(shape[key], ctx, {
		...params,
		path: [
			...params.path,
			"properties",
			key
		]
	}));
	const requiredKeys = [];
	for (const key of Object.keys(shape)) {
		const field = def.shape[key];
		if (ctx.io === "input" ? inputOptin(field) === void 0 : field._zod.optout === void 0) requiredKeys.push(key);
	}
	if (requiredKeys.length > 0) json.required = requiredKeys;
	if (def.catchall?._zod.def.type === "never") json.additionalProperties = false;
	else if (!def.catchall) {
		if (ctx.io === "output") json.additionalProperties = false;
	} else if (def.catchall) json.additionalProperties = processSchema(def.catchall, ctx, {
		...params,
		path: [...params.path, "additionalProperties"]
	});
};
var unionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const isExclusive = def.inclusive === false;
	const options = def.options.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			isExclusive ? "oneOf" : "anyOf",
			i
		]
	}));
	if (isExclusive) json.oneOf = options;
	else json.anyOf = options;
};
var intersectionProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const a = processSchema(def.left, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			0
		]
	});
	const b = processSchema(def.right, ctx, {
		...params,
		path: [
			...params.path,
			"allOf",
			1
		]
	});
	const isSimpleIntersection = (val) => "allOf" in val && Object.keys(val).length === 1;
	const allOf = [...isSimpleIntersection(a) ? a.allOf : [a], ...isSimpleIntersection(b) ? b.allOf : [b]];
	json.allOf = allOf;
	ctx.intersections.push(allOf);
};
var tupleProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	json.type = "array";
	const prefixPath = ctx.target === "draft-2020-12" ? "prefixItems" : "items";
	const restPath = ctx.target === "draft-2020-12" ? "items" : ctx.target === "openapi-3.0" ? "items" : "additionalItems";
	const prefixItems = def.items.map((x, i) => processSchema(x, ctx, {
		...params,
		path: [
			...params.path,
			prefixPath,
			i
		]
	}));
	const rest = def.rest ? processSchema(def.rest, ctx, {
		...params,
		path: [
			...params.path,
			restPath,
			...ctx.target === "openapi-3.0" ? [def.items.length] : []
		]
	}) : null;
	let minItems = def.items.length;
	while (minItems > 0) {
		const item = def.items[minItems - 1];
		if (!(ctx.io === "input" ? inputOptin(item) !== void 0 : item._zod.optout === "optional")) break;
		minItems--;
	}
	const maxItems = def.items.length;
	const isClosed = !def.rest;
	if (ctx.target === "draft-2020-12") {
		json.prefixItems = prefixItems;
		if (isClosed) json.items = false;
		else if (rest) json.items = rest;
		if (minItems > 0) json.minItems = minItems;
		if (isClosed) json.maxItems = maxItems;
	} else if (ctx.target === "openapi-3.0") {
		json.items = { anyOf: prefixItems };
		if (rest) json.items.anyOf.push(rest);
		if (minItems > 0) json.minItems = minItems;
		if (isClosed) json.maxItems = maxItems;
	} else {
		json.items = prefixItems;
		if (isClosed) json.additionalItems = false;
		else if (rest) json.additionalItems = rest;
		if (minItems > 0) json.minItems = minItems;
		if (isClosed) json.maxItems = maxItems;
	}
	const { minimum, maximum } = aggregateChecks(schema);
	if (typeof minimum === "number") json.minItems = minimum;
	if (typeof maximum === "number") json.maxItems = maximum;
};
/** JSON object keys are always strings, so a numeric record key schema is re-expressed over the
* numeric-string form the record parser matches. Deferred to `finalize`, after the flatten: a key
* behind a wrapper only carries its own `type` before then, and a union key only has its branches.
*
* A numeric bound cannot apply to a property name, so `minimum` and its siblings are dropped rather
* than carried over: keeping them beside `type: "string"` reproduces the match-nothing schema this
* exists to fix. A key that carries one therefore emits wider than the record parses — `z.record(z.number().min(5), V)`
* accepts `"3"` — which is the deliberate trade, since throwing on it would reject an ordinary schema
* outright. */
function stringifyKeyNames(bySchema, json, visited) {
	if (json.$ref) {
		if (visited.has(json)) return json;
		visited.add(json);
		const def = bySchema.get(json)?.def;
		if (!def) return json;
		const inlined = stringifyKeyNames(bySchema, def, visited);
		return inlined === def ? json : inlined;
	}
	for (const keyword of ["anyOf", "oneOf"]) {
		const branches = json[keyword];
		if (!Array.isArray(branches)) continue;
		const mapped = branches.map((branch) => stringifyKeyNames(bySchema, branch, visited));
		if (mapped.some((branch, i) => branch !== branches[i])) json = {
			...json,
			[keyword]: mapped
		};
	}
	const types = Array.isArray(json.type) ? json.type : [json.type];
	const numericType = !types.includes("string") && types.some((t) => t === "number" || t === "integer");
	const values = json.enum ?? (json.const !== void 0 ? [json.const] : void 0);
	if (!numericType && !values?.some((v) => typeof v === "number")) return json;
	const { minimum, maximum, exclusiveMinimum, exclusiveMaximum, multipleOf, format, id, ...rest } = json;
	if (rest.enum) rest.enum = rest.enum.map((v) => typeof v === "number" ? String(v) : v);
	else if (typeof rest.const === "number") rest.const = String(rest.const);
	if (!numericType) return rest;
	rest.type = "string";
	if (!values) rest.pattern = (types.includes("number") ? number$1 : integer).source;
	return rest;
}
/** Every record of one conversion, so the carriers are found in a single pass rather than once per record. */
var pendingRecords = /* @__PURE__ */ new WeakMap();
function rewriteKeyNames(ctx) {
	const bySchema = /* @__PURE__ */ new Map();
	for (const entry of ctx.seen.values()) if (entry.def && !bySchema.has(entry.schema)) bySchema.set(entry.schema, entry);
	const rewrites = /* @__PURE__ */ new Map();
	for (const record of pendingRecords.get(ctx) ?? []) {
		const seen = ctx.seen.get(record);
		const names = (seen?.def ?? seen?.schema)?.propertyNames;
		if (!names || names === true || rewrites.has(names)) continue;
		const rewritten = stringifyKeyNames(bySchema, names, /* @__PURE__ */ new Set());
		if (rewritten !== names) rewrites.set(names, rewritten);
	}
	if (!rewrites.size) return;
	for (const entry of ctx.seen.values()) for (const carrier of [entry.schema, entry.def]) {
		const rewritten = carrier && rewrites.get(carrier.propertyNames);
		if (rewritten) carrier.propertyNames = rewritten;
	}
}
var recordProcessor = (schema, ctx, _json, params) => {
	const json = _json;
	const def = schema._zod.def;
	json.type = "object";
	const keyType = def.keyType;
	const patterns = aggregateChecks(keyType).patterns;
	if (def.mode === "loose" && patterns && patterns.size > 0) {
		const valueSchema = processSchema(def.valueType, ctx, {
			...params,
			path: [
				...params.path,
				"patternProperties",
				"*"
			]
		});
		json.patternProperties = {};
		for (const pattern of patterns) assignProp(json.patternProperties, exactPattern(pattern).source, valueSchema);
	} else {
		if (ctx.target === "draft-07" || ctx.target === "draft-2020-12") {
			json.propertyNames = processSchema(def.keyType, ctx, {
				...params,
				path: [...params.path, "propertyNames"]
			});
			let pending = pendingRecords.get(ctx);
			if (!pending) {
				pending = [];
				pendingRecords.set(ctx, pending);
				ctx.deferred.push(() => rewriteKeyNames(ctx));
			}
			pending.push(schema);
		}
		json.additionalProperties = processSchema(def.valueType, ctx, {
			...params,
			path: [...params.path, "additionalProperties"]
		});
	}
	const keyValues = keyType._zod.values;
	const omittableOnInput = ctx.io === "input" && inputOptin(def.valueType) !== void 0;
	if (keyValues && !def.partial && !omittableOnInput) {
		const validKeyValues = [...keyValues].filter((v) => typeof v === "string" || typeof v === "number");
		if (validKeyValues.length > 0) json.required = validKeyValues.map(String);
	}
};
var nullableProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	const inner = processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	if (ctx.target === "openapi-3.0") {
		seen.ref = def.innerType;
		json.nullable = true;
	} else json.anyOf = [inner, { type: "null" }];
};
var nonoptionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
/** Round-trips a default value through JSON so the emitted schema is guaranteed to be valid JSON.
* A BigInt has no reliable encoding, so it goes through `unrepresentable` like any other
* unrepresentable value. Returns a sentinel when the caller must not write a default of its own. */
var UNREPRESENTABLE_DEFAULT = Symbol();
function serializeDefaultValue(value, schema, ctx, json, params) {
	let unrepresentable = false;
	const serialized = JSON.stringify(value, (_, val) => {
		if (typeof val !== "bigint") return val;
		unrepresentable = true;
		return null;
	});
	if (!unrepresentable) return JSON.parse(serialized);
	handleUnrepresentable(schema, ctx, json, params, "BigInt defaults cannot be represented in JSON Schema");
	return UNREPRESENTABLE_DEFAULT;
}
var defaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json.default = value;
};
var prefaultProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	if (ctx.io !== "input") return;
	const value = serializeDefaultValue(def.defaultValue, schema, ctx, json, params);
	if (value !== UNREPRESENTABLE_DEFAULT) json._prefault = value;
};
var catchProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	let catchValue;
	try {
		catchValue = def.catchValue(void 0);
	} catch {
		handleUnrepresentable(schema, ctx, json, params, "Dynamic catch values are not supported in JSON Schema");
		return;
	}
	json.default = catchValue;
};
var pipeProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	const inIsTransform = def.in._zod.traits.has("$ZodTransform");
	const innerType = ctx.io === "input" ? inIsTransform ? def.out : def.in : def.out;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
var readonlyProcessor = (schema, ctx, json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
	json.readOnly = true;
};
var promiseProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
var optionalProcessor = (schema, ctx, _json, params) => {
	const def = schema._zod.def;
	processSchema(def.innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = def.innerType;
};
var lazyProcessor = (schema, ctx, _json, params) => {
	const innerType = schema._zod.innerType;
	processSchema(innerType, ctx, params);
	const seen = ctx.seen.get(schema);
	seen.ref = innerType;
};
var allProcessors = {
	string: stringProcessor,
	number: numberProcessor,
	boolean: booleanProcessor,
	bigint: bigintProcessor,
	symbol: symbolProcessor,
	null: nullProcessor,
	undefined: undefinedProcessor,
	void: voidProcessor,
	never: neverProcessor,
	any: anyProcessor,
	unknown: unknownProcessor,
	date: dateProcessor,
	enum: enumProcessor,
	literal: literalProcessor,
	nan: nanProcessor,
	template_literal: templateLiteralProcessor,
	file: fileProcessor,
	success: successProcessor,
	custom: customProcessor,
	function: functionProcessor,
	transform: transformProcessor,
	map: mapProcessor,
	set: setProcessor,
	array: arrayProcessor,
	object: objectProcessor,
	union: unionProcessor,
	intersection: intersectionProcessor,
	tuple: tupleProcessor,
	record: recordProcessor,
	nullable: nullableProcessor,
	nonoptional: nonoptionalProcessor,
	default: defaultProcessor,
	prefault: prefaultProcessor,
	catch: catchProcessor,
	pipe: pipeProcessor,
	readonly: readonlyProcessor,
	promise: promiseProcessor,
	optional: optionalProcessor,
	lazy: lazyProcessor
};
function toJSONSchema(input, params) {
	if ("_idmap" in input) {
		const registry = input;
		const ctx = initializeContext({
			...params,
			processors: allProcessors
		});
		const defs = {};
		for (const entry of registry._idmap.entries()) {
			const [_, schema] = entry;
			processSchema(schema, ctx);
		}
		const schemas = {};
		ctx.external = {
			registry,
			uri: params?.uri,
			defs
		};
		for (const entry of registry._idmap.entries()) {
			const [key, schema] = entry;
			extractDefs(ctx, schema);
			assignProp(schemas, key, finalize(ctx, schema));
		}
		if (Object.keys(defs).length > 0) schemas.__shared = { [ctx.target === "draft-2020-12" ? "$defs" : "definitions"]: defs };
		return { schemas };
	}
	const ctx = initializeContext({
		...params,
		processors: allProcessors
	});
	processSchema(input, ctx);
	extractDefs(ctx, input);
	return finalize(ctx, input);
}
// node_modules/zod/v4/classic/errors.js
var _installedErrorProtos = /* @__PURE__ */ new WeakSet([Object.prototype, Error.prototype]);
function _lazyMethod(proto, key, make) {
	Object.defineProperty(proto, key, {
		configurable: true,
		enumerable: false,
		get() {
			const value = make(this);
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
			return value;
		},
		set(value) {
			Object.defineProperty(this, key, {
				value,
				configurable: true,
				writable: true
			});
		}
	});
}
var initializer = (inst, issues) => {
	$ZodError.init(inst, issues);
	inst.name = "ZodError";
	const proto = Object.getPrototypeOf(inst);
	if (_installedErrorProtos.has(proto)) return;
	_installedErrorProtos.add(proto);
	_lazyMethod(proto, "format", (self) => (mapper) => formatError(self, mapper));
	_lazyMethod(proto, "flatten", (self) => (mapper) => flattenError(self, mapper));
	_lazyMethod(proto, "addIssue", (self) => (issue) => {
		self.issues.push(issue);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	_lazyMethod(proto, "addIssues", (self) => (issues) => {
		self.issues.push(...issues);
		self.message = JSON.stringify(self.issues, jsonStringifyReplacer, 2);
	});
	Object.defineProperty(proto, "isEmpty", {
		configurable: true,
		enumerable: false,
		get() {
			return this.issues.length === 0;
		}
	});
};
var ZodError = /*@__PURE__*/ $constructor("ZodError", initializer);
var ZodRealError = /*@__PURE__*/ $constructor("ZodError", initializer, void 0, { Parent: Error });
// node_modules/zod/v4/classic/parse.js
var parse$1 = /* @__PURE__ */ _parse(ZodRealError);
var parseAsync = /* @__PURE__ */ _parseAsync(ZodRealError);
var safeParse = /* @__PURE__ */ _safeParse(ZodRealError);
var safeParseAsync = /* @__PURE__ */ _safeParseAsync(ZodRealError);
var encode = /* @__PURE__ */ _encode(ZodRealError);
var decode = /* @__PURE__ */ _decode(ZodRealError);
var encodeAsync = /* @__PURE__ */ _encodeAsync(ZodRealError);
var decodeAsync = /* @__PURE__ */ _decodeAsync(ZodRealError);
var safeEncode = /* @__PURE__ */ _safeEncode(ZodRealError);
var safeDecode = /* @__PURE__ */ _safeDecode(ZodRealError);
var safeEncodeAsync = /* @__PURE__ */ _safeEncodeAsync(ZodRealError);
var safeDecodeAsync = /* @__PURE__ */ _safeDecodeAsync(ZodRealError);
// node_modules/zod/v4/classic/schemas.js
function _ensureDefaultLocale() {
	if (!globalConfig.localeError) config(en_default());
}
function _ensureDefaultMemoizer() {
	if (!globalConfig.memoizer) config({ memoizer: memoizer() });
}
var ZodType = /*@__PURE__*/ $constructor("ZodType", (inst, def) => {
	_ensureDefaultLocale();
	$ZodType.init(inst, def);
	inst.def = def;
	inst.type = def.type;
	return inst;
}, {
	check(...chks) {
		const def = this.def;
		return this.clone(mergeDefs(def, { checks: [...def.checks ?? [], ...chks.map((ch) => typeof ch === "function" ? { _zod: {
			check: ch,
			def: { check: "custom" },
			onattach: []
		} } : ch)] }), { parent: true });
	},
	with(...chks) {
		return this.check(...chks);
	},
	clone(def, params) {
		return clone(this, def, params);
	},
	brand() {
		return this;
	},
	register(reg, meta) {
		reg.add(this, meta);
		return this;
	},
	refine(check, params) {
		return this.check(refine(check, params));
	},
	superRefine(refinement, params) {
		return this.check(superRefine(refinement, params));
	},
	overwrite(fn) {
		return this.check(/* @__PURE__ */ _overwrite(fn));
	},
	optional() {
		return optional(this);
	},
	exactOptional() {
		return exactOptional(this);
	},
	nullable() {
		return nullable(this);
	},
	nullish() {
		return optional(nullable(this));
	},
	nonoptional(params) {
		return nonoptional(this, params);
	},
	array() {
		return array(this);
	},
	or(arg) {
		return union([this, arg]);
	},
	and(arg) {
		return intersection(this, arg);
	},
	transform(tx) {
		return pipe(this, transform(tx));
	},
	default(d) {
		return _default(this, d);
	},
	prefault(d) {
		return prefault(this, d);
	},
	catch(params) {
		return _catch(this, params);
	},
	pipe(target) {
		return pipe(this, target);
	},
	readonly() {
		return readonly(this);
	},
	describe(description) {
		const cl = this.clone();
		globalRegistry.add(cl, { description });
		return cl;
	},
	meta(...args) {
		if (args.length === 0) return globalRegistry.get(this);
		const cl = this.clone();
		globalRegistry.add(cl, args[0]);
		return cl;
	},
	isOptional() {
		return this.safeParse(void 0).success;
	},
	isNullable() {
		return this.safeParse(null).success;
	},
	apply(fn, ...args) {
		return args.length === 0 ? fn(this) : fn(this, ...args);
	},
	get "~standard"() {
		return hide(this, "~standard", {
			...standardProps(this),
			jsonSchema: {
				input: createStandardJSONSchemaMethod(this, "input"),
				output: createStandardJSONSchemaMethod(this, "output")
			}
		});
	},
	set "~standard"(value) {
		own(this, "~standard", value);
	},
	parse: function _parse(data, params) {
		return parse$1(this, data, params, { callee: _parse });
	},
	parseAsync: async function _parseAsync(data, params) {
		return await parseAsync(this, data, params, { callee: _parseAsync });
	},
	safeParse(data, params) {
		return safeParse(this, data, params);
	},
	async safeParseAsync(data, params) {
		return safeParseAsync(this, data, params);
	},
	get spa() {
		return this?.safeParseAsync;
	},
	set spa(value) {
		own(this, "spa", value);
	},
	validate(data, params) {
		return validate(this, data, params);
	},
	validateAsync(data, params) {
		return validateAsync$1(this, data, params);
	},
	encode: function _encode(data, params) {
		return encode(this, data, params, { callee: _encode });
	},
	decode: function _decode(data, params) {
		return decode(this, data, params, { callee: _decode });
	},
	encodeAsync: async function _encodeAsync(data, params) {
		return await encodeAsync(this, data, params, { callee: _encodeAsync });
	},
	decodeAsync: async function _decodeAsync(data, params) {
		return await decodeAsync(this, data, params, { callee: _decodeAsync });
	},
	safeEncode(data, params) {
		return safeEncode(this, data, params);
	},
	safeDecode(data, params) {
		return safeDecode(this, data, params);
	},
	async safeEncodeAsync(data, params) {
		return safeEncodeAsync(this, data, params);
	},
	async safeDecodeAsync(data, params) {
		return safeDecodeAsync(this, data, params);
	},
	toJSONSchema(params) {
		return createToJSONSchemaMethod(this, {})(params);
	},
	get description() {
		return globalRegistry.get(this)?.description;
	},
	get _def() {
		return this._zod.def;
	}
});
/** @internal */
var _ZodString = /*@__PURE__*/ $constructor("_ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => stringProcessor(inst, ctx, json, params);
}, /*@__PURE__*/ derived({
	format: (inst) => aggregateChecks(inst).format ?? null,
	minLength: (inst) => aggregateChecks(inst).minimum ?? null,
	maxLength: (inst) => aggregateChecks(inst).maximum ?? null
}, {
	regex(...args) {
		return this.check(/* @__PURE__ */ _regex(...args));
	},
	includes(...args) {
		return this.check(/* @__PURE__ */ _includes(...args));
	},
	startsWith(...args) {
		return this.check(/* @__PURE__ */ _startsWith(...args));
	},
	endsWith(...args) {
		return this.check(/* @__PURE__ */ _endsWith(...args));
	},
	min(...args) {
		return this.check(/* @__PURE__ */ _minLength(...args));
	},
	max(...args) {
		return this.check(/* @__PURE__ */ _maxLength(...args));
	},
	length(...args) {
		return this.check(/* @__PURE__ */ _length(...args));
	},
	nonempty(...args) {
		return this.check(/* @__PURE__ */ _minLength(1, ...args));
	},
	lowercase(params) {
		return this.check(/* @__PURE__ */ _lowercase(params));
	},
	uppercase(params) {
		return this.check(/* @__PURE__ */ _uppercase(params));
	},
	trim() {
		return this.check(/* @__PURE__ */ _trim());
	},
	normalize(...args) {
		return this.check(/* @__PURE__ */ _normalize(...args));
	},
	toLowerCase() {
		return this.check(/* @__PURE__ */ _toLowerCase());
	},
	toUpperCase() {
		return this.check(/* @__PURE__ */ _toUpperCase());
	},
	slugify() {
		return this.check(/* @__PURE__ */ _slugify());
	}
}));
var ZodString = /*@__PURE__*/ $constructor("ZodString", (inst, def) => {
	$ZodString.init(inst, def);
	_ZodString.init(inst, def);
}, {
	email(params) {
		return this.check(/* @__PURE__ */ _email(ZodEmail, params));
	},
	url(params) {
		return this.check(/* @__PURE__ */ _url(ZodURL, params));
	},
	jwt(params) {
		return this.check(/* @__PURE__ */ _jwt(ZodJWT, params));
	},
	emoji(params) {
		return this.check(/* @__PURE__ */ _emoji(ZodEmoji, params));
	},
	guid(params) {
		return this.check(/* @__PURE__ */ _guid(ZodGUID, params));
	},
	uuid(params) {
		return this.check(/* @__PURE__ */ _uuid(ZodUUID, params));
	},
	uuidv4(params) {
		return this.check(/* @__PURE__ */ _uuidv4(ZodUUID, params));
	},
	uuidv6(params) {
		return this.check(/* @__PURE__ */ _uuidv6(ZodUUID, params));
	},
	uuidv7(params) {
		return this.check(/* @__PURE__ */ _uuidv7(ZodUUID, params));
	},
	nanoid(params) {
		return this.check(/* @__PURE__ */ _nanoid(ZodNanoID, params));
	},
	cuid(params) {
		return this.check(/* @__PURE__ */ _cuid(ZodCUID, params));
	},
	cuid2(params) {
		return this.check(/* @__PURE__ */ _cuid2(ZodCUID2, params));
	},
	ulid(params) {
		return this.check(/* @__PURE__ */ _ulid(ZodULID, params));
	},
	base64(params) {
		return this.check(/* @__PURE__ */ _base64(ZodBase64, params));
	},
	base64url(params) {
		return this.check(/* @__PURE__ */ _base64url(ZodBase64URL, params));
	},
	xid(params) {
		return this.check(/* @__PURE__ */ _xid(ZodXID, params));
	},
	ksuid(params) {
		return this.check(/* @__PURE__ */ _ksuid(ZodKSUID, params));
	},
	ipv4(params) {
		return this.check(/* @__PURE__ */ _ipv4(ZodIPv4, params));
	},
	ipv6(params) {
		return this.check(/* @__PURE__ */ _ipv6(ZodIPv6, params));
	},
	cidrv4(params) {
		return this.check(/* @__PURE__ */ _cidrv4(ZodCIDRv4, params));
	},
	cidrv6(params) {
		return this.check(/* @__PURE__ */ _cidrv6(ZodCIDRv6, params));
	},
	e164(params) {
		return this.check(/* @__PURE__ */ _e164(ZodE164, params));
	},
	datetime(params) {
		return this.check(/* @__PURE__ */ _isoDateTime(ZodISODateTime, params));
	},
	date(params) {
		return this.check(/* @__PURE__ */ _isoDate(ZodISODate, params));
	},
	time(params) {
		return this.check(/* @__PURE__ */ _isoTime(ZodISOTime, params));
	},
	duration(params) {
		return this.check(/* @__PURE__ */ _isoDuration(ZodISODuration, params));
	}
});
function string(params) {
	return /* @__PURE__ */ _string(ZodString, params);
}
var ZodStringFormat = /*@__PURE__*/ $constructor("ZodStringFormat", (inst, def) => {
	$ZodStringFormat.init(inst, def);
	_ZodString.init(inst, def);
});
var ZodISODateTime = /*@__PURE__*/ $constructor("ZodISODateTime", (inst, def) => {
	$ZodISODateTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODate = /*@__PURE__*/ $constructor("ZodISODate", (inst, def) => {
	$ZodISODate.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISOTime = /*@__PURE__*/ $constructor("ZodISOTime", (inst, def) => {
	$ZodISOTime.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodISODuration = /*@__PURE__*/ $constructor("ZodISODuration", (inst, def) => {
	$ZodISODuration.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodEmail = /*@__PURE__*/ $constructor("ZodEmail", (inst, def) => {
	$ZodEmail.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function email(params) {
	return /* @__PURE__ */ _email(ZodEmail, params);
}
var ZodGUID = /*@__PURE__*/ $constructor("ZodGUID", (inst, def) => {
	$ZodGUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodUUID = /*@__PURE__*/ $constructor("ZodUUID", (inst, def) => {
	$ZodUUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function uuid$1(params) {
	return /* @__PURE__ */ _uuid(ZodUUID, params);
}
var ZodURL = /*@__PURE__*/ $constructor("ZodURL", (inst, def) => {
	$ZodURL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
function url(params) {
	return /* @__PURE__ */ _url(ZodURL, params);
}
var ZodEmoji = /*@__PURE__*/ $constructor("ZodEmoji", (inst, def) => {
	$ZodEmoji.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNanoID = /*@__PURE__*/ $constructor("ZodNanoID", (inst, def) => {
	$ZodNanoID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
/**
* @deprecated CUID v1 is deprecated by its authors due to information leakage
* (timestamps embedded in the id). Use {@link ZodCUID2} instead.
* See https://github.com/paralleldrive/cuid.
*/
var ZodCUID = /*@__PURE__*/ $constructor("ZodCUID", (inst, def) => {
	$ZodCUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCUID2 = /*@__PURE__*/ $constructor("ZodCUID2", (inst, def) => {
	$ZodCUID2.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodULID = /*@__PURE__*/ $constructor("ZodULID", (inst, def) => {
	$ZodULID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodXID = /*@__PURE__*/ $constructor("ZodXID", (inst, def) => {
	$ZodXID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodKSUID = /*@__PURE__*/ $constructor("ZodKSUID", (inst, def) => {
	$ZodKSUID.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv4 = /*@__PURE__*/ $constructor("ZodIPv4", (inst, def) => {
	$ZodIPv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodIPv6 = /*@__PURE__*/ $constructor("ZodIPv6", (inst, def) => {
	$ZodIPv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv4 = /*@__PURE__*/ $constructor("ZodCIDRv4", (inst, def) => {
	$ZodCIDRv4.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodCIDRv6 = /*@__PURE__*/ $constructor("ZodCIDRv6", (inst, def) => {
	$ZodCIDRv6.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64 = /*@__PURE__*/ $constructor("ZodBase64", (inst, def) => {
	$ZodBase64.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodBase64URL = /*@__PURE__*/ $constructor("ZodBase64URL", (inst, def) => {
	$ZodBase64URL.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodE164 = /*@__PURE__*/ $constructor("ZodE164", (inst, def) => {
	$ZodE164.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodJWT = /*@__PURE__*/ $constructor("ZodJWT", (inst, def) => {
	$ZodJWT.init(inst, def);
	ZodStringFormat.init(inst, def);
});
var ZodNumber = /*@__PURE__*/ $constructor("ZodNumber", (inst, def) => {
	$ZodNumber.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => numberProcessor(inst, ctx, json, params);
	inst.isFinite = true;
}, /*@__PURE__*/ derived({
	minValue: (inst) => {
		const { minimum, exclusiveMinimum } = aggregateChecks(inst);
		return Math.max(minimum ?? Number.NEGATIVE_INFINITY, exclusiveMinimum ?? Number.NEGATIVE_INFINITY);
	},
	maxValue: (inst) => {
		const { maximum, exclusiveMaximum } = aggregateChecks(inst);
		return Math.min(maximum ?? Number.POSITIVE_INFINITY, exclusiveMaximum ?? Number.POSITIVE_INFINITY);
	},
	isInt: (inst) => {
		const { isInt, multipleOf } = aggregateChecks(inst);
		return !!isInt || !!multipleOf?.some(Number.isSafeInteger);
	},
	format: (inst) => aggregateChecks(inst).format ?? null
}, {
	gt(value, params) {
		return this.check(/* @__PURE__ */ _gt(value, params));
	},
	gte(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	min(value, params) {
		return this.check(/* @__PURE__ */ _gte(value, params));
	},
	lt(value, params) {
		return this.check(/* @__PURE__ */ _lt(value, params));
	},
	lte(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	max(value, params) {
		return this.check(/* @__PURE__ */ _lte(value, params));
	},
	int(params) {
		return this.check(int(params));
	},
	safe(params) {
		return this.check(int(params));
	},
	positive(params) {
		return this.check(/* @__PURE__ */ _gt(0, params));
	},
	nonnegative(params) {
		return this.check(/* @__PURE__ */ _gte(0, params));
	},
	negative(params) {
		return this.check(/* @__PURE__ */ _lt(0, params));
	},
	nonpositive(params) {
		return this.check(/* @__PURE__ */ _lte(0, params));
	},
	multipleOf(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	step(value, params) {
		return this.check(/* @__PURE__ */ _multipleOf(value, params));
	},
	finite() {
		return this;
	}
}));
function number(params) {
	return /* @__PURE__ */ _number(ZodNumber, params);
}
var ZodNumberFormat = /*@__PURE__*/ $constructor("ZodNumberFormat", (inst, def) => {
	$ZodNumberFormat.init(inst, def);
	ZodNumber.init(inst, def);
});
function int(params) {
	return /* @__PURE__ */ _int(ZodNumberFormat, params);
}
var ZodBoolean = /*@__PURE__*/ $constructor("ZodBoolean", (inst, def) => {
	$ZodBoolean.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => booleanProcessor(inst, ctx, json, params);
});
function boolean(params) {
	return /* @__PURE__ */ _boolean(ZodBoolean, params);
}
var ZodUnknown = /*@__PURE__*/ $constructor("ZodUnknown", (inst, def) => {
	$ZodUnknown.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => void 0;
});
function unknown() {
	return /* @__PURE__ */ _unknown(ZodUnknown);
}
var ZodNever = /*@__PURE__*/ $constructor("ZodNever", (inst, def) => {
	$ZodNever.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => neverProcessor(inst, ctx, json, params);
});
function never(params) {
	return /* @__PURE__ */ _never(ZodNever, params);
}
var ZodArray = /*@__PURE__*/ $constructor("ZodArray", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodArray.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => arrayProcessor(inst, ctx, json, params);
	inst.element = def.element;
}, {
	min(n, params) {
		return this.check(/* @__PURE__ */ _minLength(n, params));
	},
	nonempty(params) {
		return this.check(/* @__PURE__ */ _minLength(1, params));
	},
	max(n, params) {
		return this.check(/* @__PURE__ */ _maxLength(n, params));
	},
	length(n, params) {
		return this.check(/* @__PURE__ */ _length(n, params));
	},
	unwrap() {
		return this.element;
	}
});
function array(element, params) {
	return /* @__PURE__ */ _array(ZodArray, element, params);
}
var ZodObject = /*@__PURE__*/ $constructor("ZodObject", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodObjectJIT.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => objectProcessor(inst, ctx, json, params);
	installLazyProp(inst, "shape", (self) => self._zod.def.shape, false);
}, {
	keyof() {
		return _enum(Object.keys(this._zod.def.shape));
	},
	catchall(catchall) {
		return this.clone(mergeDefs(this._zod.def, { catchall }));
	},
	passthrough() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	loose() {
		return this.clone(mergeDefs(this._zod.def, { catchall: unknown() }));
	},
	strict() {
		return this.clone(mergeDefs(this._zod.def, { catchall: never() }));
	},
	strip() {
		return this.clone(mergeDefs(this._zod.def, { catchall: void 0 }));
	},
	extend(incoming) {
		return extend(this, incoming);
	},
	safeExtend(incoming) {
		return safeExtend(this, incoming);
	},
	merge(other) {
		return merge(this, other);
	},
	pick(mask) {
		return pick$1(this, mask);
	},
	omit(mask) {
		return omit(this, mask);
	},
	partial(...args) {
		return partial(ZodOptional, this, args[0]);
	},
	exactPartial(...args) {
		return partial(ZodExactOptional, this, args[0], "exactPartial");
	},
	required(...args) {
		return required(ZodNonOptional, this, args[0]);
	}
});
function object(shape, params) {
	return new ZodObject({
		type: "object",
		shape: shape ?? {},
		...normalizeParams(params)
	});
}
function strictObject(shape, params) {
	return new ZodObject({
		type: "object",
		shape,
		catchall: never(),
		...normalizeParams(params)
	});
}
function looseObject(shape, params) {
	return new ZodObject({
		type: "object",
		shape,
		catchall: unknown(),
		...normalizeParams(params)
	});
}
var ZodUnion = /*@__PURE__*/ $constructor("ZodUnion", (inst, def) => {
	$ZodUnion.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => unionProcessor(inst, ctx, json, params);
	inst.options = def.options;
});
function union(options, params) {
	return new ZodUnion({
		type: "union",
		options,
		...normalizeParams(params)
	});
}
var ZodDiscriminatedUnion = /*@__PURE__*/ $constructor("ZodDiscriminatedUnion", (inst, def) => {
	ZodUnion.init(inst, def);
	$ZodDiscriminatedUnion.init(inst, def);
});
function discriminatedUnion(discriminator, options, params) {
	return new ZodDiscriminatedUnion({
		type: "union",
		options,
		discriminator,
		...normalizeParams(params)
	});
}
var ZodIntersection = /*@__PURE__*/ $constructor("ZodIntersection", (inst, def) => {
	$ZodIntersection.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => intersectionProcessor(inst, ctx, json, params);
});
function intersection(left, right) {
	return new ZodIntersection({
		type: "intersection",
		left,
		right
	});
}
var ZodRecord = /*@__PURE__*/ $constructor("ZodRecord", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodRecord.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => recordProcessor(inst, ctx, json, params);
	inst.keyType = def.keyType;
	inst.valueType = def.valueType;
});
function record(keyType, valueType, params) {
	if (!valueType || !valueType._zod) return new ZodRecord({
		type: "record",
		keyType: string(),
		valueType: keyType,
		...normalizeParams(valueType)
	});
	return new ZodRecord({
		type: "record",
		keyType,
		valueType,
		...normalizeParams(params)
	});
}
var ZodEnum = /*@__PURE__*/ $constructor("ZodEnum", (inst, def) => {
	$ZodEnum.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => enumProcessor(inst, ctx, json, params);
	inst.enum = def.entries;
	inst.options = [...inst._zod.values];
	const keys = new Set(Object.keys(def.entries));
	inst.extract = (values, params) => {
		const newEntries = {};
		for (const value of values) if (keys.has(value)) newEntries[value] = def.entries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
	inst.exclude = (values, params) => {
		const newEntries = { ...def.entries };
		for (const value of values) if (keys.has(value)) delete newEntries[value];
		else throw new Error(`Key ${value} not found in enum`);
		return new ZodEnum({
			...def,
			checks: [],
			...normalizeParams(params),
			entries: newEntries
		});
	};
});
function _enum(values, params) {
	return new ZodEnum({
		type: "enum",
		entries: Array.isArray(values) ? Object.fromEntries(values.map((v) => [v, v])) : values,
		...normalizeParams(params)
	});
}
var ZodLiteral = /*@__PURE__*/ $constructor("ZodLiteral", (inst, def) => {
	$ZodLiteral.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => literalProcessor(inst, ctx, json, params);
	inst.values = new Set(def.values);
	Object.defineProperty(inst, "value", { get() {
		if (def.values.length > 1) throw new Error("This schema contains multiple valid literal values. Use `.values` instead.");
		return def.values[0];
	} });
});
function literal(value, params) {
	return new ZodLiteral({
		type: "literal",
		values: Array.isArray(value) ? value : [value],
		...normalizeParams(params)
	});
}
var ZodTransform = /*@__PURE__*/ $constructor("ZodTransform", (inst, def) => {
	_ensureDefaultMemoizer();
	$ZodTransform.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => transformProcessor(inst, ctx, json, params);
	inst._zod.parse = (payload, _ctx) => {
		if (_ctx.direction === "backward") throw new $ZodEncodeError(inst.constructor.name);
		payload.addIssue = (issue$1) => {
			if (typeof issue$1 === "string") payload.issues.push(issue(issue$1, payload.value, def));
			else {
				const _issue = issue$1;
				if (_issue.fatal) _issue.continue = false;
				_issue.code ?? (_issue.code = "custom");
				if (!("input" in _issue)) _issue.input = payload.value;
				_issue.inst ?? (_issue.inst = inst);
				payload.issues.push(issue(_issue));
			}
		};
		const output = def.transform(payload.value, payload);
		if (output instanceof Promise) return output.then((output) => {
			payload.value = output;
			return payload;
		});
		payload.value = output;
		return payload;
	};
});
function transform(fn) {
	return new ZodTransform({
		type: "transform",
		transform: fn
	});
}
var ZodOptional = /*@__PURE__*/ $constructor("ZodOptional", (inst, def) => {
	$ZodOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function optional(innerType) {
	return new ZodOptional({
		type: "optional",
		innerType
	});
}
var ZodExactOptional = /*@__PURE__*/ $constructor("ZodExactOptional", (inst, def) => {
	$ZodExactOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => optionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function exactOptional(innerType) {
	return new ZodExactOptional({
		type: "optional",
		innerType
	});
}
var ZodNullable = /*@__PURE__*/ $constructor("ZodNullable", (inst, def) => {
	$ZodNullable.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nullableProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nullable(innerType) {
	return new ZodNullable({
		type: "nullable",
		innerType
	});
}
var ZodDefault = /*@__PURE__*/ $constructor("ZodDefault", (inst, def) => {
	$ZodDefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => defaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeDefault = inst.unwrap;
});
function _default(innerType, defaultValue) {
	return new ZodDefault({
		type: "default",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodPrefault = /*@__PURE__*/ $constructor("ZodPrefault", (inst, def) => {
	$ZodPrefault.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => prefaultProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function prefault(innerType, defaultValue) {
	return new ZodPrefault({
		type: "prefault",
		innerType,
		get defaultValue() {
			return typeof defaultValue === "function" ? defaultValue() : shallowClone(defaultValue);
		}
	});
}
var ZodNonOptional = /*@__PURE__*/ $constructor("ZodNonOptional", (inst, def) => {
	$ZodNonOptional.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => nonoptionalProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function nonoptional(innerType, params) {
	return new ZodNonOptional({
		type: "nonoptional",
		innerType,
		...normalizeParams(params)
	});
}
var ZodCatch = /*@__PURE__*/ $constructor("ZodCatch", (inst, def) => {
	$ZodCatch.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => catchProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
	inst.removeCatch = inst.unwrap;
});
function _catch(innerType, catchValue) {
	return new ZodCatch({
		type: "catch",
		innerType,
		catchValue: typeof catchValue === "function" ? catchValue : constantCatch(catchValue)
	});
}
var ZodPipe = /*@__PURE__*/ $constructor("ZodPipe", (inst, def) => {
	$ZodPipe.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => pipeProcessor(inst, ctx, json, params);
	inst.in = def.in;
	inst.out = def.out;
});
function pipe(in_, out) {
	return new ZodPipe({
		type: "pipe",
		in: in_,
		out
	});
}
var ZodReadonly = /*@__PURE__*/ $constructor("ZodReadonly", (inst, def) => {
	$ZodReadonly.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => readonlyProcessor(inst, ctx, json, params);
	inst.unwrap = () => inst._zod.def.innerType;
});
function readonly(innerType) {
	return new ZodReadonly({
		type: "readonly",
		innerType
	});
}
var ZodCustom = /*@__PURE__*/ $constructor("ZodCustom", (inst, def) => {
	$ZodCustom.init(inst, def);
	ZodType.init(inst, def);
	inst._zod.processJSONSchema = (ctx, json, params) => customProcessor(inst, ctx, json, params);
});
function refine(fn, _params = {}) {
	return /* @__PURE__ */ _refine(ZodCustom, fn, _params);
}
function superRefine(fn, params) {
	return /* @__PURE__ */ _superRefine(fn, params);
}
// app/common/sri.ts
var title = string().trim().min(1).max(240);
var projectLink = uuid$1().nullable();
var day = string().regex(/^\d{4}-\d{2}-\d{2}$/v);
var sriStepStatuses = {
	open: "Open",
	done: "Done",
	risk: "At risk",
	renegotiated: "Renegotiated"
};
var stepStatus = _enum([
	"open",
	"done",
	"risk",
	"renegotiated"
]);
var task = object({
	id: uuid$1(),
	text: title,
	done: boolean(),
	ownerId: uuid$1().nullable().default(null),
	planId: uuid$1().nullable().default(null),
	due: day.nullable().default(null),
	status: stepStatus.default("open"),
	history: array(object({
		at: string(),
		by: string().max(120).default(""),
		status: stepStatus,
		planId: uuid$1().nullable().default(null),
		text: string().max(240).default(""),
		due: day.nullable().default(null)
	})).max(60).default([])
}).transform((step) => ({
	...step,
	status: step.done ? "done" : step.status === "done" ? "open" : step.status
}));
var paperKind = _enum(["own", "context"]).nullable();
var sriViewable = [
	".pdf",
	".png",
	".jpg",
	".jpeg",
	".txt",
	".md"
];
var sriPaperSchema = object({
	id: uuid$1(),
	title,
	fileName: string(),
	size: number().nonnegative(),
	tags: array(string().trim().max(40)).max(30),
	projectId: projectLink,
	createdAt: string(),
	openedAt: string().nullable(),
	kind: paperKind.default(null),
	description: string().max(5e3).default(""),
	ofAnswer: boolean().default(false),
	by: string().max(120).default(""),
	shares: array(uuid$1()).max(50).default([]),
	sha256: union([literal(""), string().regex(/^[\da-f]{64}$/v)]).default(""),
	here: boolean().default(true),
	origin: _enum(["own", "shared"]).default("own")
});
function paperProjects(paper) {
	return [.../* @__PURE__ */ new Set([...paper.projectId === null ? [] : [paper.projectId], ...paper.shares])];
}
var personName = string().trim().min(1).max(120);
var googleAddress = union([literal(""), email().max(200).transform((address) => address.toLowerCase())]);
var sriPersonSchema = object({
	id: uuid$1(),
	name: personName,
	zulipId: number().int().positive().nullable().default(null),
	google: googleAddress.default("")
});
var sriOneManager = "A project always has one manager. To change who that is, appoint another person as its manager: whoever was before is then a member.";
var members = array(object({
	personId: uuid$1(),
	role: _enum(["owner", "member"]),
	as: _enum([
		"",
		"lead",
		"observer"
	]).default("")
})).max(500);
var channelLink = union([literal(""), url({ protocol: /^https$/v }).max(2e3)]);
var sriEffects = [
	"meetings-thread",
	"topic-thread",
	"memo-reminder",
	"proposals-ready",
	"calendar"
];
var sriOwable = [
	"meetings-thread",
	"topic-thread",
	"proposals-ready",
	"calendar"
];
var owed = object({
	id: uuid$1(),
	what: _enum(sriEffects),
	about: uuid$1(),
	for: number().int().positive(),
	since: string().max(40),
	reason: string().max(500).default(""),
	via: string().max(80).default("")
});
var sriProjectSchema = object({
	id: uuid$1(),
	title,
	description: string().max(2e3),
	notes: string().max(2e5),
	tasks: array(task).max(1e3),
	createdAt: string(),
	openedAt: string().nullable(),
	members: members.default([]),
	channel: channelLink.default(""),
	shared: boolean().default(false),
	left: boolean().default(false),
	channelPeople: array(number().int().positive()).max(2e3).default([]),
	meetings: channelLink.default(""),
	links: array(object({
		id: uuid$1(),
		url: url({ protocol: /^https$/v }).max(2e3),
		title: string().trim().max(240).default("")
	})).max(200).default([]),
	owed: array(owed).max(50).default([])
});
var questionText = string().trim().min(1).max(500);
var questionDetail = string().max(5e3);
var answerText = string().trim().min(1).max(2e4);
var person = string().trim().max(120);
var people = array(person.min(1)).max(40);
var threads = array(url({ protocol: /^https$/v }).max(2e3)).max(20);
var destination = _enum(["anthropic", "swarm"]);
var verdict = _enum([
	"solved",
	"letter",
	"partial"
]).nullable();
var sriQuestionSchema = object({
	id: uuid$1(),
	text: questionText,
	detail: questionDetail,
	projectId: projectLink,
	createdAt: string(),
	askedBy: person.default(""),
	threads: threads.default([]),
	sentTo: destination.nullable().default(null),
	sentAt: string().nullable().default(null),
	askedOn: day.nullable().default(null),
	people: people.default([]),
	sample: boolean().default(false)
});
var sriAnswerSchema = object({
	id: uuid$1(),
	questionId: uuid$1(),
	text: answerText,
	paperId: uuid$1().nullable(),
	createdAt: string(),
	title: string().trim().max(240).default(""),
	from: _enum([
		"anthropic",
		"swarm",
		"self"
	]).default("self"),
	verdict: verdict.default(null),
	summary: string().max(5e3).default(""),
	answeredOn: day.nullable().default(null)
});
var label = string().trim().min(1).max(80);
var sprint = object({
	label,
	start: day,
	end: day
}).refine((value) => value.start <= value.end, { message: "The sprint must end on or after the day it starts." }).nullable();
var sriEventSchema = object({
	id: uuid$1(),
	label,
	date: day,
	end: day.nullable().default(null),
	place: string().trim().max(200).default(""),
	detail: string().max(5e3).default(""),
	dismissed: boolean().default(false)
}).refine((value) => value.end === null || value.date <= value.end, { message: "The event must end on or after the day it starts." });
var sriScheduleSchema = object({
	event: object({
		label,
		date: day
	}).nullable().default(null),
	sprint,
	dismissed: boolean().default(false)
});
var planText = string().max(2e3);
var planItem = object({
	questionId: uuid$1(),
	goal: planText.default(""),
	ownerId: uuid$1().nullable().default(null),
	success: planText.default(""),
	toTry: planText.default(""),
	tried: planText.default(""),
	outcome: string().max(5e3).default("")
});
var planRole = string().trim().max(40);
var sriPlanTypes = {
	plain: "Meeting",
	kickoff: "Kick-off",
	checkpoint: "Checkpoint",
	roundoff: "Round-off"
};
var planType = _enum([
	"plain",
	"kickoff",
	"checkpoint",
	"roundoff"
]);
var planPart = object({
	id: uuid$1(),
	kind: _enum([
		"text",
		"commitments",
		"blockers",
		"next",
		"decision"
	]),
	title,
	minutes: number().int().min(0).max(600).nullable().default(null),
	notes: string().max(5e3).default("")
});
var sriDecisions = {
	continue: "Continue",
	pivot: "Pivot",
	stop: "Stop"
};
function planTemplate(type) {
	switch (type) {
		case "checkpoint": return [
			{
				kind: "commitments",
				title: "To-do check",
				minutes: 10
			},
			{
				kind: "blockers",
				title: "Blockers and key updates",
				minutes: 20
			},
			{
				kind: "next",
				title: "Next week's to-dos",
				minutes: 10
			}
		];
		case "kickoff": return [
			{
				kind: "text",
				title: "How the sprint is organised",
				minutes: null
			},
			{
				kind: "text",
				title: "Object of study",
				minutes: null
			},
			{
				kind: "text",
				title: "Main hypothesis for the month",
				minutes: null
			},
			{
				kind: "text",
				title: "Success criteria",
				minutes: null
			},
			{
				kind: "text",
				title: "4-week deliverables",
				minutes: null
			},
			{
				kind: "text",
				title: "Decision criteria",
				minutes: null
			},
			{
				kind: "next",
				title: "Week 1 to-dos",
				minutes: null
			}
		];
		case "roundoff": return [
			{
				kind: "text",
				title: "Review against the sprint charter",
				minutes: null
			},
			{
				kind: "decision",
				title: "Decision: continue, pivot or stop",
				minutes: null
			},
			{
				kind: "text",
				title: "Retro on the process",
				minutes: null
			}
		];
		default: return [];
	}
}
var clock = string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/v);
var planLength = number().int().min(5).max(1440);
function isZone(zone) {
	try {
		new Intl.DateTimeFormat("en-US", { timeZone: zone }).format(0);
		return zone !== "";
	} catch {
		return false;
	}
}
var planZone = string().max(60).refine((zone) => zone === "" || isZone(zone), { message: "That is not a time zone." });
var sriFollowKinds = {
	outcome: "Agreed",
	todo: "To-do",
	status: "Status of a to-do",
	decision: "Decision",
	answer: "Answer",
	meeting: "Follow-up meeting",
	charter: "Sprint charter",
	post: "Summary"
};
var charterText = string().max(3e3).default("");
var charterParts = {
	object: charterText,
	hypothesis: charterText,
	success: charterText,
	deliverables: charterText,
	criteria: charterText
};
var sriFollowCardSchema = object({
	id: uuid$1(),
	kind: _enum([
		"outcome",
		"todo",
		"answer",
		"meeting",
		"post",
		"status",
		"decision",
		"charter"
	]),
	stepId: uuid$1().nullable().default(null),
	status: stepStatus.nullable().default(null),
	fields: object(charterParts).default({
		object: "",
		hypothesis: "",
		success: "",
		deliverables: "",
		criteria: ""
	}),
	state: _enum([
		"proposed",
		"accepted",
		"rejected"
	]).default("proposed"),
	text: string().max(5e3).default(""),
	questionId: uuid$1().nullable().default(null),
	owner: string().trim().max(120).default(""),
	date: day.nullable().default(null),
	time: clock.nullable().default(null),
	questions: array(uuid$1()).max(50).default([]),
	people: array(object({
		name: string().trim().max(120),
		role: planRole
	})).max(50).default([]),
	source: string().max(1e3).default(""),
	made: string().max(2e3).default(""),
	decidedBy: string().max(120).default(""),
	decidedAt: string().default("")
});
var follow = object({
	draftedAt: string(),
	by: string().max(120),
	from: string().max(300),
	cards: array(sriFollowCardSchema).max(80),
	announced: boolean().default(false)
}).nullable().default(null);
var memoText = string().max(2e3).default("");
var memo = object({
	state: memoText,
	changed: memoText,
	blockers: memoText,
	next: memoText,
	by: string().max(120).default(""),
	at: string()
}).nullable().default(null);
var charter = object({
	...charterParts,
	decisionDay: day.nullable().default(null),
	by: string().max(120).default(""),
	at: string(),
	approvedBy: string().max(120).default(""),
	approvedAt: string().default("")
}).nullable().default(null);
var sriPlanSchema = object({
	id: uuid$1(),
	projectId: uuid$1(),
	title,
	date: day.nullable(),
	time: clock.nullable(),
	zone: planZone.default(""),
	minutes: planLength.default(60),
	people: array(object({
		personId: uuid$1(),
		role: planRole
	})).max(200),
	guests: array(email().max(200)).max(100).default([]),
	items: array(planItem).max(50),
	type: planType.default("plain"),
	objectives: string().max(5e3).default(""),
	place: string().trim().max(200).default(""),
	parts: array(planPart).max(30).default([]),
	decision: _enum([
		"",
		"continue",
		"pivot",
		"stop"
	]).default(""),
	series: object({
		id: uuid$1(),
		weeks: number().int().min(1).max(52),
		slot: day
	}).nullable().default(null),
	reading: array(object({
		id: uuid$1(),
		title,
		paperId: uuid$1().nullable().default(null),
		url: string().max(2e3).default("")
	})).max(50).default([]),
	held: boolean().default(false),
	ownerId: uuid$1().nullable().default(null),
	summary: string().max(5e3).default(""),
	decisions: array(object({
		id: uuid$1(),
		text: string().trim().min(1).max(1e3),
		by: string().max(120).default(""),
		at: string()
	})).max(100).default([]),
	memo,
	reminded: string().default(""),
	scheduled: object({
		by: number().int().positive(),
		at: string().max(40),
		ids: array(object({
			to: number().int().positive(),
			id: number().int().positive()
		})).max(300)
	}).nullable().default(null),
	charter,
	follow,
	thread: string().max(2e3).default(""),
	event: object({
		id: string().min(1).max(1024),
		url: string().max(2e3),
		meet: string().max(2e3),
		invited: array(string().max(200)).max(200),
		sentAt: string(),
		by: uuid$1().nullable().default(null),
		master: string().max(1024).default(""),
		organiser: string().max(200).default(""),
		foreign: boolean().default(false)
	}).nullable().default(null),
	createdAt: string()
});
var agents = object({
	see: boolean().default(false),
	act: boolean().default(false),
	approve: boolean().default(false),
	space: uuid$1().nullable().default(null),
	kept: array(uuid$1()).max(5e3).default([])
}).default({
	see: false,
	act: false,
	approve: false,
	space: null,
	kept: []
});
var sriApprovals = ["follow-accept", "plan-charter-approve"];
var sriLibrarySchema = object({
	version: literal(1),
	papers: array(sriPaperSchema),
	projects: array(sriProjectSchema),
	questions: array(sriQuestionSchema).default([]),
	answers: array(sriAnswerSchema).default([]),
	schedule: sriScheduleSchema.nullable().default(null),
	events: array(sriEventSchema).max(500).default([]),
	people: array(sriPersonSchema).max(5e3).default([]),
	me: uuid$1().nullable().default(null),
	plans: array(sriPlanSchema).max(2e3).default([]),
	sampled: boolean().default(false),
	sampleRound: number().int().default(0),
	agents
});
var sriActionSchema = discriminatedUnion("type", [
	object({
		type: literal("create-project"),
		title,
		description: string().max(2e3),
		channel: channelLink.default("").describe("Link to the project's Zulip channel, or an empty string for none.")
	}).describe("Makes a new project with no notes, to-dos, links or meetings. The person whose library this is becomes its only member, as manager, once the library knows from Zulip who they are; before that the project starts with nobody in it."),
	object({
		type: literal("save-project"),
		id: uuid$1(),
		title,
		description: string().max(2e3),
		notes: string().max(2e5),
		tasks: array(task).max(1e3).describe("The project's complete list of to-dos after the change. Each has its id, text, done, ownerId (the person whose it is to do, or null), planId (the planned meeting it came out of, or null), due (the day it is due by, or null), status and history."),
		channel: channelLink.optional().describe("Link to the project's Zulip channel, or an empty string for none. Left out, it stays as it is.")
	}).describe("Replaces a project's title, description, notes and its whole list of to-dos (tasks) with what is given. A to-do that is not in `tasks` is deleted, and no history is written for a status changed this way: to add, change or remove one to-do use add-task, set-task or delete-task. Members, links, meetings and the meetings conversation are not touched."),
	object({
		type: literal("sync-people"),
		me: number().int().positive().nullable().describe("The Zulip number of the account signed in on this computer. Null, or a number that is not among the library's people after this, leaves who the library takes its own person to be unchanged."),
		people: array(object({
			zulipId: number().int().positive().describe("The account's number in Zulip."),
			name: personName,
			email: string().max(320)
		})).max(5e3).describe("The organization's accounts, as Zulip lists them.")
	}).describe("Brings the library's people up to date with the organization's Zulip accounts and records which of them is the person whose library this is. The app writes this after it has read the list from Zulip. An account is matched by its Zulip number, or else by name to a person added by hand, who then becomes that account and takes Zulip's name; unknown accounts are added and nobody is removed. A new or newly matched person with no Google account whose email is in the organization's Google domain gets that address as their Google account."),
	object({
		type: literal("link-google"),
		personId: uuid$1(),
		google: googleAddress.describe("The Google account's email address, kept in lower case. An empty string takes the link away.")
	}).describe("Sets the Google account linked to one of the library's people, which is the address their invitations to meetings go to. It replaces the address that was linked; an empty string removes the link. Nothing is sent to anyone."),
	object({
		type: literal("add-member"),
		id: uuid$1().describe("The project's id."),
		name: personName.describe("The person's name, not an id. Compared without regard to upper and lower case.")
	}).describe("Puts a person in a project, by name. If the library knows nobody by that name, a new person with that name is added to the library first. The first person put in a project that nobody is in becomes its manager, anyone after that a plain member; someone already in it is left as they are. In a shared project who is in it is said by the service it is shared on, and what is set here is replaced by that at the next sync."),
	object({
		type: literal("member-role"),
		id: uuid$1().describe("The project's id."),
		personId: uuid$1(),
		role: _enum(["owner", "member"]).describe("`owner` is shown as Manager: the one person who puts people in the project and takes them out. `member` is a plain member.")
	}).describe("Appoints someone who is in a project as its manager, or makes someone a plain member. A project has one manager, always: appointing a person makes whoever was manager before a plain member, and the person appointed is no longer its scientific lead or an observer. Making the only manager a member is refused; appoint another person instead. Fails if the person is not in the project. In a shared project the roles are said by the service it is shared on, and what is set here is replaced by that at the next sync."),
	object({
		type: literal("member-as"),
		id: uuid$1().describe("The project's id."),
		personId: uuid$1(),
		as: _enum([
			"",
			"lead",
			"observer"
		]).describe("`lead` is the scientific lead, `observer` an observer, an empty string neither.")
	}).describe("Says what else a member of a project is in it: its scientific lead, an observer, or neither. A project has one scientific lead, so whoever was it becomes a plain member. For a manager nothing is set: a manager is that and nothing beside it. Fails if the person is not in the project."),
	object({
		type: literal("project-meetings"),
		id: uuid$1().describe("The project's id."),
		thread: channelLink.describe("Link to the Zulip conversation, or an empty string for none.")
	}).describe("Records which one conversation of a project's Zulip channel its meetings are posted in, as a link. It only stores the link: it does not make the conversation and posts nothing in it."),
	object({
		type: literal("project-link"),
		id: uuid$1().describe("The project's id."),
		url: url({ protocol: /^https$/v }).max(2e3),
		title: string().trim().max(240).default("").describe("What the link is called. May be empty.")
	}).describe("Adds to a project a link to something else that bears on it, such as a Zulip conversation or a wiki page. Does nothing if the project already has a link with that address, so it cannot be used to rename one."),
	object({
		type: literal("project-unlink"),
		id: uuid$1().describe("The project's id."),
		linkId: uuid$1().describe("The id of the link, as listed in the project's links.")
	}).describe("Takes one link off a project's list of links. Fails if the project has no link with that id."),
	object({
		type: literal("plan-sprint"),
		projectId: uuid$1(),
		title: title.describe("The name of every meeting that is given none of its own."),
		zone: planZone.describe("The time zone all the days and times are said in, as an IANA name such as Europe/Amsterdam. An empty string means this computer's own time."),
		place: string().trim().max(200).default("").describe("Where all the meetings are held. May be empty."),
		objectives: string().max(5e3).default("").describe("What the meetings are to bring, for every meeting that is given none of its own."),
		meetings: array(object({
			date: day,
			time: clock.nullable().describe("When it starts, as HH:MM on a 24-hour clock in `zone`; null for no time yet."),
			minutes: planLength.default(60).describe("How long it lasts, in minutes."),
			planType: planType.describe("What kind of meeting it is, which says what parts its agenda starts with: `kickoff` opens a sprint, `checkpoint` is the weekly look at how it goes, `roundoff` closes it with a decision, `plain` starts with no parts."),
			title: title.optional(),
			objectives: string().max(5e3).optional()
		})).min(1).max(52).describe("The meetings to plan, one entry for each.")
	}).describe("Plans a sprint's meetings in a project in one go: one planned meeting for each entry in `meetings`, each with the agenda parts its type starts with and no topics. More than one are made a series, whose number of weeks between meetings is taken from the two earliest days. In each meeting are the person whose library this is, who also owns it, and every member of the project who is not an observer. Nothing is put in a calendar and nobody is told."),
	object({
		type: literal("drop-member"),
		id: uuid$1().describe("The project's id."),
		personId: uuid$1()
	}).describe("Takes a person out of a project; does nothing if they are not in it. Their to-dos and their places in the project's meetings stay as they are, and they stay among the library's people. In a shared project who is in it is said by the service it is shared on, and what is set here is replaced by that at the next sync."),
	object({
		type: literal("plan-meeting"),
		projectId: uuid$1(),
		questionId: uuid$1().nullable().describe("The id of a topic (question) of the same project to put on its agenda, or null for none yet."),
		title: title.optional().describe("Left out, the name is Meeting on followed by the topic's title, or just Meeting where no topic is given."),
		planType: planType.optional().describe("What kind of meeting it is: `plain` (the default, an agenda with no parts), `kickoff`, `checkpoint` or `roundoff`, each of which starts with its own agenda parts.")
	}).describe("Plans one new meeting (plan) in a project, with no day, time or place yet, 60 minutes long and not in a series. It is added as the last of the library's planned meetings, which is how to find its id afterwards. The person whose library this is is put in it and owns it, once the library knows who they are. Nothing is put in a calendar and nobody is told."),
	object({
		type: literal("save-plan"),
		id: uuid$1().describe("The planned meeting's id."),
		title,
		date: day.nullable().describe("The day it is on; null for no day yet."),
		time: clock.nullable().describe("When it starts, as HH:MM on a 24-hour clock in the meeting's time zone; null for no time yet."),
		minutes: planLength.describe("How long it lasts, in minutes."),
		zone: planZone.optional().describe("The time zone its day and time are said in, as an IANA name such as Europe/Amsterdam; an empty string means this computer's own time. Left out, it stays as it is."),
		planType: planType.optional().describe("Gives this meeting alone another type (`plain`, `kickoff`, `checkpoint`, `roundoff`): agenda parts of the old type with nothing noted under them go, parts with notes stay, and the new type's parts are put before them. Left out, the type stays."),
		scope: _enum([
			"one",
			"following",
			"all"
		]).default("one").describe("For a meeting of a series, which of its meetings are changed: `one` is this meeting only, `following` this one and those after it that were not held yet, `all` this one and every other that was not held yet. It makes no difference for a meeting that is not in a series."),
		objectives: string().max(5e3).optional().describe("What the meeting is to bring: its objectives or deliverables. Left out, it stays as it is."),
		place: string().trim().max(200).optional().describe("Where it is held. Left out, it stays as it is.")
	}).describe("Changes a planned meeting's name, day, time and length, and where given its time zone, type, objectives and place. Name, day, time and length are always written, so send the present values of those that are to stay. With a wider `scope`, whichever of name, time, length and zone is changed is changed for the other meetings in scope too, and a change of day moves each of them by as many days; objectives, place and type are this meeting's alone. Only the library changes: an event the meeting has in Google Calendar is not updated by this."),
	object({
		type: literal("plan-repeat"),
		id: uuid$1().describe("The id of the planned meeting that becomes the first of the series."),
		weeks: number().int().min(1).max(52).describe("How many weeks lie between one meeting and the next."),
		count: number().int().min(2).max(52).describe("How many meetings the series has in all, this one included.")
	}).describe("Makes a planned meeting the first of a series by adding `count` minus one more meetings, one every `weeks` weeks after its day. Each new meeting has the same name, type, time, zone, length, people, guests, objectives, place and owner, the agenda parts its type starts with, and no topics; the types are not turned into kick-off, checkpoints and round-off (plan-sprint lays those out). Fails if the meeting has no day yet or is in a series already."),
	object({
		type: literal("plan-part"),
		id: uuid$1().describe("The planned meeting's id."),
		partId: uuid$1().describe("The id of the part of its agenda."),
		title: title.optional(),
		minutes: number().int().min(0).max(600).nullable().optional().describe("How many minutes the part is given; null for not said. Left out, it stays as it is."),
		notes: string().max(5e3).optional().describe("What is noted under the part; it replaces the notes that were there. Left out, they stay.")
	}).describe("Changes one part of a planned meeting's agenda (a part is an agenda entry that is not a topic, such as Blockers and key updates): its title, its minutes or the notes under it. What is left out stays as it is. Fails if the meeting has no such part."),
	object({
		type: literal("plan-part-add"),
		id: uuid$1().describe("The planned meeting's id."),
		title
	}).describe("Adds a part with this title at the end of the parts of a planned meeting's agenda, as plain text with no minutes and no notes yet. Fails when the agenda has 30 parts already."),
	object({
		type: literal("plan-part-drop"),
		id: uuid$1().describe("The planned meeting's id."),
		partId: uuid$1().describe("The id of the part of its agenda.")
	}).describe("Takes a part off a planned meeting's agenda, together with whatever was noted under it. Fails if the meeting has no such part."),
	object({
		type: literal("plan-decision"),
		id: uuid$1().describe("The planned meeting's id."),
		decision: _enum([
			"",
			"continue",
			"pivot",
			"stop"
		]).describe("An empty string means nothing was decided yet.")
	}).describe("Records what a meeting decided about its sprint: continue, pivot or stop, or nothing yet. It is shown on a round-off, but it is set on whichever meeting is named. This is not the list of decisions in a meeting's record, which plan-decided adds to."),
	object({
		type: literal("plan-people-copy"),
		id: uuid$1().describe("The id of the planned meeting whose people are copied."),
		scope: _enum(["following", "all"]).describe("`following` is the meetings of the series after this one that were not held yet, `all` every other meeting of the series that was not held yet.")
	}).describe("Gives other meetings of a series the same people, with their roles, and the same guests as this meeting has. It replaces whoever those meetings had; meetings that were held are left as they are. Does nothing for a meeting that is not in a series, and sends no invitations."),
	object({
		type: literal("plan-guest"),
		id: uuid$1().describe("The planned meeting's id."),
		email: email().max(200).transform((address) => address.toLowerCase()).describe("The guest's email address, kept in lower case."),
		on: boolean().describe("True puts the address among the meeting's guests, false takes it off.")
	}).describe("Puts an email address among a planned meeting's guests, or takes it off. A guest is someone invited by address alone, who is of this meeting only and is not added to the library's people. Only the meeting's list changes: this sends no invitation and does not update a calendar event."),
	object({
		type: literal("plan-question"),
		id: uuid$1().describe("The planned meeting's id."),
		questionId: uuid$1().describe("The id of the topic (question)."),
		on: boolean().describe("True puts the topic on the meeting's agenda, false takes it off.")
	}).describe("Puts a topic (question) on a planned meeting's agenda, or takes it off. A topic can only be put on a meeting of its own project, and putting on one that is there already changes nothing. Taking it off also discards what the meeting said about it: its goal, owner, success, what to try, what was tried and the outcome."),
	object({
		type: literal("plan-item"),
		id: uuid$1().describe("The planned meeting's id."),
		questionId: uuid$1().describe("The id of the topic (question), which must be on the meeting's agenda."),
		goal: planText.optional().describe("What the meeting is to reach on this topic."),
		ownerId: uuid$1().nullable().optional().describe("The id of the person who owns that goal; null for nobody. Whoever owns a goal counts as being in the meeting."),
		success: planText.optional().describe("What would count as success."),
		toTry: planText.optional().describe("What is going to be tried."),
		tried: planText.optional().describe("What has been tried already."),
		outcome: string().max(5e3).optional().describe("What was agreed on the topic and what happens next, for a meeting that was held.")
	}).describe("Changes what a planned meeting says about one topic on its agenda: the goal, who owns it, what counts as success, what will be tried, what was tried and the outcome. Each field given replaces what was there; what is left out stays as it is. Fails if the topic is not on that meeting's agenda (plan-question puts it there)."),
	object({
		type: literal("plan-person"),
		id: uuid$1().describe("The planned meeting's id."),
		name: personName.describe("The person's name, not an id. Compared without regard to upper and lower case.")
	}).describe("Puts a person in a planned meeting, by name, with no role. If the library knows nobody by that name, a new person with that name is added to the library first. Does nothing if they are in the meeting already; sends no invitation and does not update a calendar event."),
	object({
		type: literal("plan-role"),
		id: uuid$1().describe("The planned meeting's id."),
		personId: uuid$1(),
		role: planRole.describe("What they are there as, in free words: the app offers Moderator, Lead and Audit. An empty string means no role.")
	}).describe("Says what a person is in a planned meeting as. If the person is not in the meeting yet, this puts them in it with that role. Fails if the library has no such person."),
	object({
		type: literal("plan-drop-person"),
		id: uuid$1().describe("The planned meeting's id."),
		personId: uuid$1()
	}).describe("Takes a person out of a planned meeting; does nothing if they were not put in it. Someone who owns a goal on its agenda still counts as in the meeting for that reason until the goal is given to another. A calendar event is not updated by this."),
	object({
		type: literal("plan-held"),
		id: uuid$1().describe("The planned meeting's id."),
		held: boolean()
	}).describe("Marks a planned meeting as held, or with false as not held after all. Nothing else is changed by it. A meeting that is held is left alone when another meeting of its series is changed or deleted with a scope."),
	object({
		type: literal("plan-thread"),
		id: uuid$1().describe("The planned meeting's id."),
		thread: union([literal(""), url({ protocol: /^https$/v }).max(2e3)]).describe("Link to the Zulip conversation, or an empty string for none.")
	}).describe("Records the Zulip conversation a planned meeting was posted as, by its link. The app writes this after it has posted the meeting; the action itself posts nothing."),
	object({
		type: literal("delete-plan"),
		id: uuid$1().describe("The planned meeting's id."),
		scope: _enum([
			"one",
			"following",
			"all"
		]).default("one").describe("For a meeting of a series, which of its meetings are deleted: `one` is this meeting only, `following` this one and those after it that were not held yet, `all` this one and every other that was not held yet. It makes no difference for a meeting that is not in a series."),
		events: _enum(["cancelled", "keep"]).default("cancelled").describe("What is said of the meetings' events in Google Calendar. `cancelled`, the default, says they were cancelled already: a meeting that still has one is then refused. `keep` deletes such a meeting all the same and leaves its event in Google Calendar untouched, where it stays for those invited and nobody is told.")
	}).describe("Deletes a planned meeting with its agenda, record, memo, charter and proposals; for one of a series, `scope` says which others go with it. Refuses if any meeting that would go still has an event in Google Calendar, unless `events` is `keep`: then the meetings are deleted and their events stay in the calendar as they are. The action itself never touches Google Calendar. The to-dos that came out of the meeting stay in the project."),
	object({
		type: literal("plan-reading"),
		id: uuid$1().describe("The planned meeting's id."),
		paperId: uuid$1().describe("The id of the artifact (paper).")
	}).describe("Puts an artifact (paper) of this library on a planned meeting's list of things to read before it, under the title the artifact has now. Does nothing if it is on the list already, and refuses the file of an answer, which is no artifact. What a meeting's people are to read is shared with them: the artifact becomes one of the meeting's project as well (filed under it if it was filed under none, else shared in it besides), as paper-share does. The action itself sends the file nowhere; the app sends the files of a shared project's artifacts to the service."),
	object({
		type: literal("plan-drop-reading"),
		id: uuid$1().describe("The planned meeting's id."),
		readingId: uuid$1().describe("The id of the entry on the meeting's reading list, which is not the artifact's id.")
	}).describe("Takes an entry off a planned meeting's list of things to read before it. The artifact itself stays in the library. Does nothing if the list has no such entry."),
	object({
		type: literal("plan-reading-url"),
		id: uuid$1().describe("The planned meeting's id."),
		readingId: uuid$1().describe("The id of the entry on the meeting's reading list, which is not the artifact's id."),
		url: union([literal(""), url({ protocol: /^https$/v }).max(2e3)]).describe("Link to the file in Zulip, or an empty string for none.")
	}).describe("Records where in Zulip the file of an entry on a meeting's reading list was put for the others. The app writes this after it has uploaded the file; the action itself uploads nothing. Does nothing if the list has no such entry."),
	object({
		type: literal("plan-follow"),
		id: uuid$1().describe("The planned meeting's id."),
		follow: object({
			by: string().max(120).describe("The name of whoever asked for the draft."),
			from: string().max(300).describe("What the draft was made from, in words: which notes or transcript."),
			cards: array(sriFollowCardSchema).max(80).describe("The proposals. `kind` says what accepting one would do: `outcome` notes `text` as agreed on the topic `questionId` of the agenda; `todo` adds a to-do (`text`, `owner` by name, `date` as the day it is due); `status` changes where the to-do `stepId` stands to `status`, with for a renegotiation its new words in `text` and day in `date`; `decision` adds `text` to the meeting's decisions; `answer` gives the topic `questionId` the answer `text`; `meeting` plans a follow-up meeting named `text` on `date` at `time` with `people` (by name) and `questions` (topic ids); `charter` writes the sprint's charter from `fields`, with the day of the decision meeting in `date`; `post` is the meeting's summary. `source` is the words of the notes it rests on. Leave out `state`, `made`, `decidedBy` and `decidedAt`: a card sent as accepted is kept as accepted without anything being done.")
		}).nullable().describe("The new draft, or null to take the whole draft off the meeting.")
	}).describe("Puts on a planned meeting the draft of what follows from it: a list of proposals (cards), each one change that is made only when someone accepts it (follow-accept). A new draft replaces the proposals that were not accepted; those already accepted stay, in front, and the list is cut off at 80. It also clears the mark that the draft was announced in the meeting's conversation. With `follow` null every proposal is removed, though what accepted ones made stays."),
	object({
		type: literal("follow-card"),
		id: uuid$1().describe("The id of the planned meeting the proposal is on."),
		cardId: uuid$1().describe("The id of the proposal (card)."),
		state: _enum(["proposed", "rejected"]).optional().describe("`rejected` says no to the proposal, `proposed` puts it back as undecided. Left out, it stays as it is."),
		by: string().max(120).optional().describe("The name of whoever says no. It is recorded only together with the state `rejected`."),
		text: string().max(5e3).optional(),
		owner: string().trim().max(120).optional().describe("Whose a proposed to-do would be, by name and not by id."),
		date: day.nullable().optional().describe("For a to-do the day it is due by, for a follow-up meeting its day, for a renegotiated to-do its new day, for a charter the day of the decision meeting. Null for none."),
		time: clock.nullable().optional().describe("For a follow-up meeting, when it starts, as HH:MM. Null for none."),
		fields: object(charterParts).optional().describe("For a charter proposal, all five parts of the charter; they replace the ones the proposal had.")
	}).describe("Changes a proposal (card) of a meeting's draft before it is decided, says no to it, or puts it back as undecided. What is left out stays as it is. Refuses a proposal that was accepted already, and refuses to empty the text of any proposal but a status change or a charter. Saying yes is follow-accept."),
	object({
		type: literal("follow-accept"),
		id: uuid$1().describe("The id of the planned meeting the proposal is on."),
		cardId: uuid$1().describe("The id of the proposal (card)."),
		by: string().max(120).describe("The name of whoever says yes. It is kept on the proposal and on the decision, status change or charter approval it makes."),
		made: string().max(2e3).optional().describe("Only for a summary (`post`) proposal: the link to where the app posted the summary in Zulip, kept on the proposal.")
	}).describe("Says yes to a proposal (card) of a meeting's draft and makes the change it proposes: what was agreed is added to the topic's outcome on the agenda, a to-do is added to the project, a to-do's status is changed, a decision is added to the meeting's record, a topic gets an answer, a follow-up meeting is planned, the sprint's charter is written on the kick-off of the series and approved, or the meeting's summary is set. A summary is only kept on the meeting: this posts nothing in Zulip. Does nothing if the proposal was accepted already, and refuses one with nothing in it."),
	object({
		type: literal("follow-announced"),
		id: uuid$1().describe("The planned meeting's id.")
	}).describe("Records that the meeting's Zulip conversation was told that the draft of proposals is ready. The app writes this after it has posted that notice, so that it is not posted twice; the action itself posts nothing. Does nothing if the meeting has no draft."),
	object({
		type: literal("plan-owner"),
		id: uuid$1().describe("The planned meeting's id."),
		ownerId: uuid$1().nullable().describe("The id of the person whose meeting it is; null for nobody."),
		scope: _enum([
			"one",
			"following",
			"all"
		]).default("one").describe("For a meeting of a series, which of its meetings are changed: `one` is this meeting only, `following` this one and those after it that were not held yet, `all` this one and every other that was not held yet. It makes no difference for a meeting that is not in a series.")
	}).describe("Says whose a planned meeting is: the one who runs it. It is their app that sends the reminder of a missing memo, and their agent that reads the meeting's transcript. The owner need not be among the meeting's people, and is not put among them by this."),
	object({
		type: literal("plan-attach"),
		id: uuid$1().describe("The planned meeting's id."),
		mine: boolean().describe("Whether the event is in the calendar of the person whose library this is. If not, it is kept as someone else's event, which is theirs alone to change."),
		organiser: string().max(200).default("").describe("The email address of whoever the event belongs to in the calendar; an empty string if it is not known."),
		people: array(string().max(200)).max(200).default([]).describe("The email addresses invited to the event."),
		occurrence: object({
			id: string().min(1).max(1024).describe("The event's id in Google Calendar."),
			date: day,
			time: clock,
			zone: planZone,
			minutes: planLength,
			url: string().max(2e3).default("").describe("Link to the event's page in Google Calendar."),
			meet: string().max(2e3).default("").describe("The event's Google Meet link, if it has one.")
		}).describe("The calendar event as it was read from Google Calendar; for an event that repeats, the one occurrence to link to.")
	}).describe("Links a planned meeting that is in the library to an event that is in Google Calendar already. The app writes this after it has read the event; nothing is sent to the calendar or to anyone. The meeting takes the event's day, time, zone and length; invited addresses that are the Google account of someone the library knows put that person in the meeting, and the others become its guests. Refuses if the meeting has a calendar event already or the event is linked to another meeting."),
	object({
		type: literal("plan-summary"),
		id: uuid$1().describe("The planned meeting's id."),
		summary: string().max(5e3)
	}).describe("Sets the summary in a planned meeting's record: what the meeting came to, in a few lines. It replaces the summary that was there, and an empty string clears it. Nothing is posted in Zulip by this."),
	object({
		type: literal("plan-decided"),
		id: uuid$1().describe("The planned meeting's id."),
		text: string().trim().min(1).max(1e3).describe("What was decided."),
		by: string().max(120).default("").describe("The name of whoever records the decision; an empty string if not said.")
	}).describe("Adds a decision the meeting took to the list of decisions in its record, with the time it was added. This list is separate from a round-off's continue, pivot or stop, which plan-decision sets."),
	object({
		type: literal("plan-undecided"),
		id: uuid$1().describe("The planned meeting's id."),
		decisionId: uuid$1().describe("The id of the decision, as listed in the meeting's record.")
	}).describe("Takes one decision off the list of decisions in a planned meeting's record. Fails if the record has no decision with that id."),
	object({
		type: literal("plan-memo"),
		id: uuid$1().describe("The planned meeting's id."),
		memo: object({
			state: memoText.describe("Where the project stands now."),
			changed: memoText.describe("What changed since the last meeting."),
			blockers: memoText.describe("What blocks the work."),
			next: memoText.describe("What is committed to for the week after.")
		}).nullable().describe("The memo's four parts, or null to take the memo away. A part that is left out is written as empty."),
		by: string().max(120).default("").describe("The name of whoever writes the memo. With an empty string the name already on the memo stays.")
	}).describe("Writes or replaces the weekly memo a checkpoint meeting is prepared with, and notes the time; with `memo` null the memo is taken away. All four parts are written each time, so send the ones that are to stay. It is meant for a checkpoint, but it is set on whichever meeting is named. With a memo nobody is reminded of it; a reminder that already waits in Zulip is taken back by the app of the person whose meeting it is when that app next runs, and is sent all the same if it does not run before the memo is due."),
	object({
		type: literal("plan-reminded"),
		id: uuid$1().describe("The planned meeting's id.")
	}).describe("Records, with the present time, that the meeting's people were reminded that it has no memo yet. The app of the person whose meeting it is writes this after it has sent the reminders in Zulip, or after Zulip has sent the ones that waited there, so that they are sent once; the action itself reminds nobody."),
	object({
		type: literal("plan-scheduled"),
		id: uuid$1().describe("The planned meeting's id."),
		scheduled: sriPlanSchema.shape.scheduled.unwrap().unwrap().nullable().describe("What waits in Zulip, or null for nothing: `by` is the Zulip number of the person from whose account the messages were scheduled (only they can take them back), `at` the time they are to be sent as an ISO time, which is when the memo is due, and `ids` one entry for each person written to, with their Zulip number `to` and Zulip's own number `id` of the scheduled message.")
	}).describe("Records which direct messages wait in Zulip, as scheduled messages, to remind a meeting's people that its memo is due; with null, that none waits any more. The app of the person whose meeting it is writes this after it has scheduled them from that person's own account, or taken them back. The action itself schedules, sends and takes back nothing: writing it by hand makes the app believe in messages that are not there, or forget ones that are."),
	object({
		type: literal("plan-charter"),
		id: uuid$1().describe("The id of the planned meeting the charter is kept on. Name the kick-off of the series: the charter is written on whichever meeting is named."),
		charter: object({
			...charterParts,
			decisionDay: day.nullable().optional().describe("The day of the decision meeting. Null takes it away. Left out, it stays as it is, and for a charter that had none it becomes the day of the last meeting of the series.")
		}).nullable().describe("The charter's parts (object of study, hypothesis for the month, success criteria, 4-week deliverables, decision criteria), or null to take the charter away. A part that is left out is written as empty."),
		fromNotes: boolean().default(false).describe("If true, each part given as empty is filled with what is noted under the part of this meeting's agenda whose title matches it."),
		by: string().max(120).default("").describe("The name of whoever writes it. It is recorded only when the meeting has no charter yet.")
	}).describe("Writes or replaces the charter of a sprint, which belongs on the kick-off meeting of its series; with `charter` null it is taken away. All five parts are written each time, so send the ones that are to stay. Any change takes its approval away, so that it has to be approved again; who first wrote it and when stay."),
	object({
		type: literal("plan-charter-approve"),
		id: uuid$1().describe("The id of the planned meeting that holds the charter."),
		by: string().max(120).describe("The name of whoever approves it.")
	}).describe("Marks a sprint's charter as approved, with who approved it and the present time. Fails if the meeting named holds no charter. A later change to the charter takes the approval away again."),
	object({
		type: literal("plan-link"),
		projectId: uuid$1(),
		title: title.describe("The name of every meeting made."),
		planType: planType.optional().describe("The type of the meeting when one meeting is made (`plain` if left out). It is not used when a series is made."),
		mine: boolean().describe("Whether the event is in the calendar of the person whose library this is. If not, it is kept as someone else's event, which is theirs alone to change."),
		organiser: string().max(200).default("").describe("The email address of whoever the event belongs to in the calendar; an empty string if it is not known."),
		master: string().max(1024).default("").describe("For an event that repeats, the id in Google Calendar of the repeating event the occurrences are of; an empty string for an event of its own."),
		people: array(string().max(200)).max(200).default([]).describe("The email addresses invited to the event."),
		occurrences: array(object({
			id: string().min(1).max(1024).describe("The occurrence's id in Google Calendar."),
			date: day,
			time: clock,
			zone: planZone,
			minutes: planLength,
			url: string().max(2e3).default("").describe("Link to the event's page in Google Calendar."),
			meet: string().max(2e3).default("").describe("The event's Google Meet link, if it has one.")
		})).min(1).max(60).describe("The event as it was read from Google Calendar: one entry, or for an event that repeats one entry for each occurrence that is to become a meeting.")
	}).describe("Makes planned meetings in a project out of an event that is in Google Calendar already: one meeting for each occurrence given that is not linked to a meeting yet. The app writes this after it has read the event; nothing is sent to the calendar or to anyone. More than one occurrence makes a series, whose first meeting is a kick-off, the last a round-off and those between checkpoints. Invited addresses that are the Google account of someone the library knows put that person in the meetings, and the others become guests; it refuses if every occurrence is linked already."),
	object({
		type: literal("add-task"),
		projectId: uuid$1(),
		text: title.describe("What is to be done."),
		ownerId: uuid$1().nullable().default(null).describe("The id of the person whose it is to do; null for nobody."),
		planId: uuid$1().nullable().default(null).describe("The id of the planned meeting it came out of, which must be a meeting of the same project; null for none."),
		due: day.nullable().default(null).describe("The day it is to be done by; null for none.")
	}).describe("Adds a to-do (task) to a project, as the last of its list, open and with no history. Whose it is, the meeting it came out of and the day it is due by can each be left out."),
	object({
		type: literal("set-task"),
		projectId: uuid$1().describe("The id of the project the to-do is in."),
		id: uuid$1().describe("The to-do's id."),
		done: boolean().optional().describe("The older way to say where it stands: true sets the status to done, false sets a done to-do back to open. It is not used when `status` is given."),
		ownerId: uuid$1().nullable().optional().describe("The id of the person whose it is to do; null for nobody. Left out, it stays as it is."),
		status: stepStatus.optional().describe("Where it stands: `open`, `done`, `risk` (at risk of not being done by its day) or `renegotiated` (its words or its day were changed by agreement)."),
		due: day.nullable().optional().describe("The day it is to be done by; null for none. Left out, it stays as it is."),
		text: title.optional(),
		by: string().max(120).default("").describe("The name of whoever makes the change, which goes into the to-do's history with a change of status."),
		at: uuid$1().nullable().default(null).describe("The id of the planned meeting on whose page the change is made, which goes into the history too; null when it is not made at a meeting.")
	}).describe("Changes one to-do (task) of a project: whose it is, where it stands, its words or the day it is due by. What is left out stays as it is. A change of status is added to the to-do's history with the time, `by` and `at`; with the status `renegotiated`, `text` and `due` are the new words and day and the old ones are kept in the history."),
	object({
		type: literal("delete-task"),
		projectId: uuid$1().describe("The id of the project the to-do is in."),
		id: uuid$1().describe("The to-do's id.")
	}).describe("Removes one to-do (task) from a project, with its history. Fails if the project has no to-do with that id."),
	object({
		type: literal("channel-people"),
		id: uuid$1().describe("The project's id."),
		people: array(number().int().positive()).max(2e3).describe("Zulip account numbers. The list replaces the one kept.")
	}).describe("Records which Zulip accounts were last seen both in a project and in its Zulip channel. The app writes this after it has compared the two, to tell next time who was newly put in one from who was taken out of the other. It is this computer's own note: it puts nobody in the project or the channel and takes nobody out."),
	object({
		type: literal("agents"),
		see: boolean().describe("Whether the whole library is kept on the overlay service for the person's agents to read."),
		act: boolean().describe("Whether the app does for agents what only it can do: the calendar, a post in Zulip, deleting a project. It is kept as false whenever `see` is false."),
		approve: boolean().default(false).describe("Whether an agent may say the person's own yes: to a proposal of what follows from a meeting (follow-accept) and to a sprint's charter (plan-charter-approve). It is kept as false whenever `see` is false.")
	}).describe("Sets the person's three switches for what their agents may have beyond the projects shared with them: seeing the whole library, having the app act for them, and saying the person's yes to proposals and charters. All are written each time. Switching `see` off also empties the list of projects that were on the service for agents alone; the action itself puts nothing on the service and takes nothing off."),
	object({
		type: literal("agents-keep"),
		id: uuid$1().describe("The project's id.")
	}).describe("Records that a project was put on the overlay service for the person's agents alone, and not because the person shares it, so that it is taken off again when agents may no longer see the library. The app writes this after it has put the project there; the action itself puts nothing on the service."),
	object({
		type: literal("visit-project"),
		id: uuid$1()
	}).describe("Notes the present time as when the project was last opened on this computer. Nothing else about the project changes, and the note is not shared with the others in it."),
	object({
		type: literal("delete-project"),
		id: uuid$1()
	}).describe("Deletes a project from this library with its notes, to-dos, links and every meeting planned in it. Its topics stay, filed under no project. Its artifacts are taken out of it as paper-share with `on` false does: one that was added on this computer stays, filed under the next project it is shared in or under none; one that came from the project and is in no other goes, with its file. Refuses while any of its meetings has an event in Google Calendar. For a shared project the others keep it, and it comes back here unless the person was taken out of it on the service first."),
	object({
		type: literal("save-paper"),
		id: uuid$1().describe("The id of the artifact (paper)."),
		title,
		tags: array(string().trim().max(40)).max(30).describe("All its tags; the list replaces the one it had."),
		projectId: projectLink.describe("The id of the project it is filed under; null for none."),
		kind: paperKind.optional().describe("`own` for the person's own work, `context` for something kept as context (a paper by others, a reference), null for not said. Left out, it stays as it is."),
		description: string().max(5e3).optional().describe("What it is and why it is kept. Left out, it stays as it is.")
	}).describe("Changes what is said about an artifact (paper in the code): its title, tags and project, and where given its kind and description. Title, tags and project are always written, so send the present values of those that are to stay. An artifact filed under a project is shared with the people of that project. Filed under another project, it leaves the one it was filed under, and the reading lists of that project's meetings, unless it is shared there as well; filed under none while it is shared in further projects, it is filed under the first of those; one that came from a project and is then in none leaves the library. The file itself is not touched."),
	object({
		type: literal("mark-paper"),
		id: uuid$1().describe("The id of the artifact (paper)."),
		kind: paperKind.describe("`own` for the person's own work, `context` for something kept as context (a paper by others, a reference), null for not said.")
	}).describe("Says only which kind an artifact (paper) is: the person's own work, context, or not said. Nothing else about it changes."),
	object({
		type: literal("delete-paper"),
		id: uuid$1().describe("The id of the artifact (paper).")
	}).describe("Deletes an artifact (paper) from the library and its file from this computer. An answer that had it as its file stays, without a file. It is taken off the reading lists of meetings, except where its file was put in Zulip for the others: there its title and that link stay. An artifact that is in a shared project is deleted for the others in it too."),
	object({
		type: literal("paper-share"),
		id: uuid$1().describe("The id of the artifact (paper)."),
		projectId: uuid$1().describe("The id of the project it is shared in or taken out of."),
		on: boolean().describe("True shares the artifact in the project, false takes it out of it.")
	}).describe("Shares an artifact (paper) in one more project, or takes it out of one. An artifact in a project is shared with the people of that project: they see it listed, and its file is kept on the service for them once the app has sent it. Shared in a project while it is filed under none, it is filed under that one; otherwise the project is added to the further ones it is shared in. Taken out of the project it is filed under, it is filed under the next it is shared in, or under none; it also comes off the reading lists of that project's meetings (where its file was put in Zulip, its title and that link stay). An artifact that came from a project and is left in none is removed from this library, file and all; one added on this computer stays. Refuses the file of an answer, which is no artifact, and fails if there is no such project to share it in."),
	object({
		type: literal("ask"),
		text: questionText.describe("The topic's short title."),
		detail: questionDetail.describe("The topic's full statement. May be empty."),
		projectId: projectLink.describe("The id of the project it is filed under; null for none."),
		askedBy: person.default("").describe("The name of whoever asked; an empty string if not said."),
		threads: threads.default([]).describe("Links to the Zulip conversations it came out of."),
		askedOn: day.nullable().default(null).describe("The day it was asked, where that is not the day it is written down here; null otherwise.")
	}).describe("Adds a topic (question in the code) to the library, filed under a project or under none. It starts as not sent, with no answers and nobody working on it. Only the library changes: the action itself opens no conversation in Zulip."),
	object({
		type: literal("save-question"),
		id: uuid$1(),
		text: questionText.describe("The topic's short title."),
		detail: questionDetail.describe("The topic's full statement. May be empty."),
		projectId: projectLink.describe("The id of the project it is filed under; null for none."),
		askedBy: person.describe("The name of whoever asked; an empty string if not said."),
		threads: threads.describe("All the links to the Zulip conversations it came out of; the list replaces the one it had."),
		askedOn: day.nullable().optional().describe("The day it was asked, where that is not the day it was written down; null for none. Left out, it stays as it is.")
	}).describe("Changes a topic (question): its title, statement, project, who asked it and the conversations it came out of are all written, so send the present values of those that are to stay. Filing it under another project, or under none, takes it off the agenda of every meeting of the project it leaves, with what those meetings said about it. Who works on it, whether it was sent, and its answers are not touched."),
	object({
		type: literal("question-people"),
		id: uuid$1().describe("The id of the topic (question)."),
		people: people.describe("Their names, not ids. The list replaces the one that was there.")
	}).describe("Says who is working on a topic (question), by name. The whole list is replaced, so send everyone who is to stay; a name given twice, whatever its case, is kept once. The names need not be people the library knows."),
	object({
		type: literal("delete-question"),
		id: uuid$1()
	}).describe("Deletes a topic (question) together with all its answers and the files those answers had. It is also taken off the agenda of every meeting it was on."),
	object({
		type: literal("send-questions"),
		ids: array(uuid$1()).min(1).max(500).describe("The ids of the topics (questions)."),
		to: destination.nullable().describe("Who they were sent to, and so who answers them: `anthropic` or `swarm` (the organization's own swarm). Null marks them as not sent.")
	}).describe("Marks topics (questions) as sent to a destination, with the present time, or with `to` null as not sent. Despite its name it sends nothing anywhere: it only records that a bundle was handed over. If one id is unknown, none is marked."),
	object({
		type: literal("answer"),
		questionId: uuid$1().describe("The id of the topic (question)."),
		text: answerText,
		paperId: uuid$1().nullable().describe("The id of a file in the library that holds the answer in full; null for none. A file named here is the answer's own from then on: it is no longer listed as an artifact, and it is deleted when no answer names it any more."),
		title: string().trim().max(240).describe("May be empty."),
		from: _enum([
			"anthropic",
			"swarm",
			"self"
		]).describe("Who gave the answer: `anthropic`, `swarm` (the organization's own swarm), or `self` for one written here by hand."),
		verdict: verdict.describe("How far the answer gets: `solved` (solved according to the spirit), `letter` (solved according to the letter, spirit unclear), `partial` (not solved or partially solved); null for not judged."),
		summary: string().max(5e3).describe("Its key points, one to a line, each as a label, a colon and what it says (labels such as Covered, Missing, Method, Sizes). May be empty."),
		answeredOn: day.nullable().default(null).describe("The day it was given, where that is not the day it is posted here; null otherwise.")
	}).describe("Adds an answer to a topic (question). A topic can have several answers; this never replaces one. If `paperId` names an artifact, that artifact becomes this answer's file and stops being an artifact."),
	object({
		type: literal("save-answer"),
		id: uuid$1(),
		text: answerText,
		paperId: uuid$1().nullable().describe("The id of the file that holds the answer in full; null for none. If this no longer names the file the answer had, that file is deleted."),
		title: string().trim().max(240).describe("May be empty."),
		from: _enum([
			"anthropic",
			"swarm",
			"self"
		]).describe("Who gave the answer: `anthropic`, `swarm` (the organization's own swarm), or `self` for one written here by hand."),
		verdict: verdict.describe("How far the answer gets: `solved` (solved according to the spirit), `letter` (solved according to the letter, spirit unclear), `partial` (not solved or partially solved); null for not judged."),
		summary: string().max(5e3).describe("Its key points, one to a line, each as a label, a colon and what it says (labels such as Covered, Missing, Method, Sizes). May be empty."),
		answeredOn: day.nullable().optional().describe("The day it was given, where that is not the day it was posted here; null for none. Left out, it stays as it is.")
	}).describe("Changes an answer: its text, file, title, who gave it, verdict and summary are all written, so send the present values of those that are to stay. It stays with the topic it answers. Sending `paperId` as null, or as another file, deletes the file the answer had."),
	object({
		type: literal("delete-answer"),
		id: uuid$1()
	}).describe("Deletes one answer; its topic and the topic's other answers stay. The file the answer had as its own, if any, is deleted with it."),
	object({
		type: literal("save-sprint"),
		sprint: sprint.describe("The sprint's name, its first day and its last day; null for no sprint.")
	}).describe("Sets the one sprint the app's status bar counts down to, or with null takes it away. It replaces the sprint that was set. It has nothing to do with a project's sprint meetings (plan-sprint) and changes no meeting."),
	object({
		type: literal("save-event"),
		id: uuid$1().nullable().describe("The id of the event to change; null to add a new one."),
		label: label.describe("The event's name."),
		date: day.describe("Its day, or its first day when it runs over several."),
		end: day.nullable().describe("Its last day when it runs over several days; null for a single day."),
		place: string().trim().max(200).describe("May be empty."),
		detail: string().max(5e3).describe("May be empty.")
	}).describe("Adds, or with an `id` changes, an event: something with a date that the group goes to or works towards, such as a retreat or a deadline. This is an entry in the library's own list, not a planned meeting and not a calendar event. All fields are written each time, and a new or changed event is shown again in the notice bar even if its notice had been closed."),
	object({
		type: literal("delete-event"),
		id: uuid$1()
	}).describe("Deletes an event (a retreat, a deadline) from the library's list of events. This is not a planned meeting: those are deleted with delete-plan."),
	object({
		type: literal("dismiss-event"),
		id: uuid$1()
	}).describe("Marks the notice of an event in the bar across the top of the app as closed. The event itself stays, and saving it again shows the notice again."),
	object({
		type: literal("owe"),
		projectId: uuid$1(),
		what: _enum(sriOwable).describe("Which thing is owed: `meetings-thread` (the conversation in the project's Zulip channel that its meetings are posted in), `topic-thread` (a topic's own conversation there), `proposals-ready` (the note in a meeting's thread that proposals are there to decide) or `calendar` (the meeting's event in Google Calendar). The reminder that a checkpoint's memo is due is not among them: it is never owed, since the app of the person whose meeting it is keeps it waiting in Zulip or sends it itself."),
		about: uuid$1().describe("The id of what it is about: the project for `meetings-thread`, the topic (question) for `topic-thread`, the planned meeting for the other two."),
		reason: string().max(500).default("").describe("What was in the way of doing it now, in words."),
		via: string().max(80).default("").describe("The agent through which the change was made, if one.")
	}).describe("Records on a project that something the app does outside the library is still owed for a change that was made: a post in Zulip or the calendar event. It posts nothing and makes no event. The record is for the person whose library this is; their app does what is owed when it is next open (a calendar event only where they let the app act for their agents), and the record goes by itself once the thing is done (the project has its meetings conversation, the topic its thread, the meeting was announced or has its event) or is no longer wanted. Owed twice, it is kept once, with the newer reason. Refuses what is not due as things stand."),
	object({
		type: literal("owed-drop"),
		projectId: uuid$1(),
		owedId: uuid$1().describe("The id of the record, as the project's `owed` list has it.")
	}).describe("Takes a record of something owed off a project without doing it: for a post or an event that is not wanted after all. What was owed is then not done by anyone.")
]);
object({
	draft: string().min(1).max(80),
	text: string().trim().max(500),
	detail: string().max(5e3),
	thread: url({ protocol: /^https$/v }).max(2e3),
	askedBy: person,
	muse: _enum([
		"none",
		"asked",
		"done",
		"failed"
	]),
	askedOn: day.nullable().default(null)
});
object({
	title: string().trim().min(1).max(240),
	description: string().max(2e3),
	channel: url({ protocol: /^https$/v }).max(2e3),
	members: array(number().int().positive()).max(2e3)
});
function throughAgent(name, agent) {
	const through = `, through their agent ${agent === "" ? "(unnamed)" : agent}`;
	return `${(name === "" ? "The person" : name).slice(0, 120 - through.length)}${through}`;
}
function personNamed(library, name) {
	const wanted = name.trim().toLowerCase();
	return library.people.find((one) => one.name.toLowerCase() === wanted);
}
function planPeople(library, plan) {
	const owners = new Set(plan.items.map((item) => item.ownerId));
	const roles = new Map(plan.people.map((one) => [one.personId, one.role]));
	return [.../* @__PURE__ */ new Set([...roles.keys(), ...owners])].flatMap((id) => {
		const person = library.people.find((one) => one.id === id);
		return person ? [{
			person,
			role: roles.get(person.id) ?? "",
			owns: owners.has(person.id),
			added: roles.has(person.id)
		}] : [];
	});
}
function planInvited(library, plan) {
	const inIt = planPeople(library, plan).map((one) => one.person);
	const invited = inIt.filter((one) => one.google !== "");
	return {
		invited,
		unlinked: inIt.filter((one) => one.google === ""),
		addresses: [.../* @__PURE__ */ new Set([...invited.map((one) => one.google), ...plan.guests])]
	};
}
function zonePlace(zone) {
	return (zone.split("/").at(-1) ?? zone).replaceAll("_", " ");
}
function zonedMoment(day, clock, zone) {
	const [year, month, date] = day.split("-").map(Number);
	const [hour, minute] = clock.split(":").map(Number);
	if (!isZone(zone)) return new Date(year, month - 1, date, hour, minute);
	const wall = Date.UTC(year, month - 1, date, hour, minute);
	const ahead = (at) => {
		const parts = new Intl.DateTimeFormat("en-US", {
			timeZone: zone,
			hourCycle: "h23",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit"
		}).formatToParts(new Date(at));
		const part = (type) => Number(parts.find((one) => one.type === type)?.value);
		return Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute")) - at;
	};
	return new Date(wall - ahead(wall - ahead(wall)));
}
function planTimes(plan) {
	if (plan.date === null || plan.time === null) return;
	const start = zonedMoment(plan.date, plan.time, plan.zone);
	return {
		start,
		end: new Date(start.getTime() + plan.minutes * 6e4)
	};
}
function planSteps(library, planId) {
	return library.projects.flatMap((project) => project.tasks.filter((step) => step.planId === planId));
}
function seriesOf(library, plan) {
	const { series } = plan;
	if (series === null) return [plan];
	return library.plans.filter((one) => one.series?.id === series.id).toSorted((a, b) => (a.date ?? a.series.slot).localeCompare(b.date ?? b.series.slot) || (a.time ?? "").localeCompare(b.time ?? ""));
}
function seriesNeighbours(library, plan) {
	const all = seriesOf(library, plan);
	const at = all.findIndex((one) => one.id === plan.id);
	return {
		before: all[at - 1],
		after: all[at + 1],
		at: at + 1,
		of: all.length
	};
}
function sprintCharter(library, plan) {
	const holder = seriesOf(library, plan).find((one) => one.charter !== null);
	return holder?.charter ? {
		charter: holder.charter,
		of: holder
	} : void 0;
}
function memoDue(plan) {
	const times = planTimes(plan);
	return times && plan.type === "checkpoint" ? /* @__PURE__ */ new Date(times.start.getTime() - 864e5) : void 0;
}
function seriesScope(library, plan, scope) {
	if (scope === "one" || plan.series === null) return [plan];
	const all = seriesOf(library, plan);
	const from = scope === "all" ? 0 : all.findIndex((one) => one.id === plan.id);
	return all.filter((one, index) => one.id === plan.id || index >= from && !one.held);
}
function planLead(library, plan) {
	const people = planPeople(library, plan);
	const as = (role) => people.find((one) => one.role.trim().toLowerCase() === role)?.person;
	return as("lead") ?? as("moderator");
}
function planQuestions(library, plan) {
	return plan.items.map((item) => library.questions.find((one) => one.id === item.questionId)?.text ?? "A topic since deleted");
}
function planNameIsBare(plan, questions) {
	const name = plan.title.trim();
	return name === "Meeting" || name.startsWith("Meeting on ") || questions.includes(name);
}
function planName(library, plan, limit = 160) {
	const project = library.projects.find((one) => one.id === plan.projectId)?.title ?? "";
	const questions = planQuestions(library, plan);
	const lead = planLead(library, plan);
	const more = questions.length > 1 ? ` (+${questions.length - 1} more)` : "";
	const led = lead ? ` · led by ${lead.name}` : "";
	const start = project === "" || plan.title.trim().toLowerCase().startsWith(`${project.toLowerCase()}:`) ? "" : `${project}: `;
	const own = planNameIsBare(plan, questions) ? "" : plan.title.trim();
	const { at, of } = seriesNeighbours(library, plan);
	const kind = plan.type === "plain" ? "" : `${sriPlanTypes[plan.type].toLowerCase()}${plan.series === null ? "" : ` ${at} of ${of}`}`;
	const named = [plan.title.trim(), kind].filter(Boolean).join(", ");
	const about = questions.length === 0 ? named : own === "" ? [questions[0], kind].filter(Boolean).join(", ") : `${named}: ${questions[0]}`;
	const room = Math.max(20, limit - start.length - more.length - led.length);
	return `${start}${about.length > room ? `${about.slice(0, room - 1).trimEnd()}…` : about}${more}${led}`;
}
function planAgenda(library, plan) {
	const project = library.projects.find((one) => one.id === plan.projectId)?.title ?? "";
	const lead = planLead(library, plan);
	const questions = planQuestions(library, plan);
	const lines = [...plan.parts.map((part) => `${part.title}${part.minutes === null ? "" : ` (${part.minutes} min)`}`), ...questions.map((text, index) => {
		const goal = plan.items[index].goal.trim().split("\n")[0] ?? "";
		return `${text}${goal === "" ? "" : ` (goal: ${goal})`}`;
	})];
	return [[
		project,
		plan.type === "plain" ? "" : sriPlanTypes[plan.type],
		lead ? `led by ${lead.name}` : ""
	].filter(Boolean).join(" · "), ...lines.length === 0 ? ["Agenda: no topic yet."] : ["Agenda:", ...lines.map((line, index) => `${index + 1}. ${line}`)]].filter(Boolean).join("\n");
}
function planMarkdown(library, plan) {
	const people = planPeople(library, plan);
	const name = (id) => library.people.find((one) => one.id === id)?.name ?? "";
	const line = (label, text) => text.trim() === "" ? [] : [`- **${label}:** ${text.trim()}`];
	const steps = planSteps(library, plan.id);
	const when = plan.date === null ? "No day yet" : `${plan.date}${plan.time === null ? "" : ` ${plan.time}`}${plan.time === null || plan.zone === "" ? "" : ` ${zonePlace(plan.zone)} time`}`;
	return [
		`**${plan.held ? "Held" : "Planned"}${plan.type === "plain" ? "" : ` ${sriPlanTypes[plan.type].toLowerCase()}`}:** ${when}${plan.date !== null && plan.time !== null ? `, ${plan.minutes} minutes` : ""}`,
		...people.length === 0 && plan.guests.length === 0 ? [] : [`**People:** ${[...people.map((one) => one.role === "" ? one.person.name : `${one.person.name} (${one.role})`), ...plan.guests.length === 0 ? [] : [`${plan.guests.length} ${plan.guests.length === 1 ? "guest" : "guests"} by email`]].join(", ")}`],
		...plan.place.trim() === "" ? [] : [`**Where:** ${plan.place.trim()}`],
		...plan.objectives.trim() === "" ? [] : [
			"",
			"**Objectives and deliverables**",
			plan.objectives.trim()
		],
		...plan.parts.flatMap((part) => [
			"",
			`**${part.title}**${part.minutes === null ? "" : ` (${part.minutes} min)`}`,
			...part.kind === "decision" && plan.decision !== "" ? [`- **Decided:** ${sriDecisions[plan.decision]}`] : [],
			...part.notes.trim() === "" ? [] : [part.notes.trim()]
		]),
		...plan.items.flatMap((item, index) => {
			const question = library.questions.find((one) => one.id === item.questionId);
			return [
				"",
				`**${index + 1}. ${question?.text ?? "A topic since deleted"}**`,
				...line("Objectives", item.goal),
				...line("Owner", name(item.ownerId)),
				...line("Success", item.success),
				...line("To try", item.toTry),
				...line("Tried already", item.tried),
				...plan.held ? line("Agreed", item.outcome) : []
			];
		}),
		...plan.reading.length === 0 ? [] : [
			"",
			"**To read beforehand**",
			...plan.reading.map((one) => one.url === "" ? `- ${one.title}` : `- [${one.title}](${one.url})`)
		],
		...steps.length === 0 ? [] : [
			"",
			"**To do**",
			...steps.map((step) => `- ${step.done ? "✔ " : ""}${step.text}${[
				name(step.ownerId),
				step.due === null ? "" : `by ${step.due}`,
				step.status === "risk" || step.status === "renegotiated" ? sriStepStatuses[step.status].toLowerCase() : ""
			].some(Boolean) ? ` (${[
				name(step.ownerId),
				step.due === null ? "" : `by ${step.due}`,
				step.status === "risk" || step.status === "renegotiated" ? sriStepStatuses[step.status].toLowerCase() : ""
			].filter(Boolean).join(", ")})` : ""}`)
		]
	].join("\n");
}
var workspaceName = "Central Command";
function emptyLibrary() {
	return {
		version: 1,
		papers: [],
		projects: [],
		questions: [],
		answers: [],
		schedule: null,
		events: [],
		people: [],
		me: null,
		plans: [],
		sampled: false,
		sampleRound: 0,
		agents: {
			see: false,
			act: false,
			approve: false,
			space: null,
			kept: []
		}
	};
}
function topicInLink(topic) {
	return encodeURIComponent(topic).replaceAll(".", "%2E").replaceAll("%", ".");
}
function zulipChannel(url) {
	const match = /#narrow\/(?:channel|stream)\/(?<id>\d+)(?<slug>-[^\/]*)?/v.exec(url);
	if (!match?.groups || !URL.canParse(url)) return;
	return {
		origin: new URL(url).origin,
		id: Number(match.groups.id),
		slug: match.groups.slug ?? ""
	};
}
function zulipTopicLink(channel, topic, message) {
	return `${channel.origin}/#narrow/channel/${channel.id}${channel.slug}/topic/${topicInLink(topic)}${message === void 0 ? "" : `/near/${message}`}`;
}
function zulipTopic(url) {
	const part = /#narrow\/(?:channel|stream)\/[^\/]*\/topic\/(?<topic>[^\/]*)/v.exec(url)?.groups?.topic;
	if (part === void 0) return;
	try {
		return decodeURIComponent(part.replaceAll(/\.(?=[\dA-F]{2})/gv, "%"));
	} catch {
		return;
	}
}
function toDay(date) {
	const pad = (value) => String(value).padStart(2, "0");
	return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function addDays(date, days) {
	return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}
function daysBetween(from, to) {
	const utc = (value) => {
		const [year, month, date] = value.split("-").map(Number);
		return Date.UTC(year, month - 1, date);
	};
	return Math.round((utc(to) - utc(from)) / 864e5);
}
function upcomingEvents(events, today) {
	return events.filter((event) => (event.end ?? event.date) >= today).toSorted((a, b) => a.date.localeCompare(b.date));
}
object({
	inShort: string().max(800),
	decisions: array(object({
		text: string(),
		from: number()
	})).max(40),
	actions: array(object({
		owner: string(),
		task: string(),
		due: string(),
		from: number()
	})).max(40),
	questions: array(object({
		text: string(),
		from: number()
	})).max(40),
	discussion: array(object({
		topic: string(),
		gist: string(),
		from: number()
	})).max(40)
});
// app/common/sri-follow.ts
var followNotesLimit = 6e4;
object({
	version: literal(1),
	today: string(),
	meeting: object({
		title: string(),
		project: string(),
		date: string().nullable(),
		time: string().nullable(),
		zone: string(),
		lead: string(),
		people: array(object({
			name: string(),
			role: string()
		})),
		agenda: array(object({
			id: string(),
			question: string(),
			goal: string(),
			success: string(),
			owner: string(),
			agreed: string()
		}))
	}),
	notes: string().max(followNotesLimit),
	people: array(string()),
	questions: array(object({
		id: string(),
		text: string()
	})),
	commitments: array(object({
		id: string(),
		text: string(),
		owner: string(),
		due: string().nullable(),
		status: string(),
		fromLast: boolean()
	})),
	nextMeeting: string().nullable()
});
var sourced = { source: string().max(1e3).catch("") };
var cardText = string().trim().min(1).max(5e3);
var followProposalSchema = discriminatedUnion("kind", [
	object({
		kind: literal("outcome"),
		question: string(),
		text: cardText,
		...sourced
	}),
	object({
		kind: literal("todo"),
		text: cardText,
		owner: string().max(120).catch(""),
		due: string().regex(/^\d{4}-\d{2}-\d{2}$/v).nullable().catch(null),
		...sourced
	}),
	object({
		kind: literal("status"),
		step: string(),
		status: _enum([
			"open",
			"done",
			"risk",
			"renegotiated"
		]),
		text: string().max(240).catch(""),
		due: string().regex(/^\d{4}-\d{2}-\d{2}$/v).nullable().catch(null),
		...sourced
	}),
	object({
		kind: literal("decision"),
		text: cardText,
		...sourced
	}),
	object({
		kind: literal("charter"),
		object: string().max(3e3).catch(""),
		hypothesis: string().max(3e3).catch(""),
		success: string().max(3e3).catch(""),
		deliverables: string().max(3e3).catch(""),
		criteria: string().max(3e3).catch(""),
		decisionDay: string().regex(/^\d{4}-\d{2}-\d{2}$/v).nullable().catch(null),
		...sourced
	}),
	object({
		kind: literal("answer"),
		question: string(),
		text: cardText,
		...sourced
	}),
	object({
		kind: literal("meeting"),
		title: cardText,
		date: string().regex(/^\d{4}-\d{2}-\d{2}$/v).nullable().catch(null),
		time: string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/v).nullable().catch(null),
		questions: array(string()).max(50).catch([]),
		people: array(object({
			name: string().max(120),
			role: string().max(40).catch("")
		})).max(50).catch([]),
		...sourced
	}),
	object({
		kind: literal("post"),
		text: cardText,
		...sourced
	})
]);
object({
	status: _enum([
		"queued",
		"running",
		"done",
		"failed",
		"expired"
	]),
	id: string().optional(),
	cards: array(unknown()).max(200).optional(),
	detail: string().optional()
});
function followRequest(library, plan, notes, today) {
	const name = (id) => library.people.find((one) => one.id === id)?.name ?? "";
	const project = library.projects.find((one) => one.id === plan.projectId);
	const inIt = planPeople(library, plan);
	const { before, after } = seriesNeighbours(library, plan);
	let text = notes.trim();
	if (text.length > 6e4) {
		text = text.slice(0, followNotesLimit);
		const line = text.lastIndexOf("\n");
		text = line > 48e3 ? text.slice(0, line) : text;
	}
	return {
		version: 1,
		today,
		meeting: {
			title: plan.title,
			project: project?.title ?? "",
			date: plan.date,
			time: plan.time,
			zone: plan.zone,
			lead: planLead(library, plan)?.name ?? "",
			people: inIt.map((one) => ({
				name: one.person.name,
				role: one.role
			})),
			agenda: plan.items.map((item) => ({
				id: item.questionId,
				question: library.questions.find((one) => one.id === item.questionId)?.text ?? "",
				goal: item.goal,
				success: item.success,
				owner: name(item.ownerId),
				agreed: item.outcome
			}))
		},
		notes: text,
		people: [.../* @__PURE__ */ new Set([...(project?.members ?? []).map((one) => name(one.personId)), ...inIt.map((one) => one.person.name)])].filter(Boolean),
		questions: library.questions.filter((one) => one.projectId === plan.projectId).map((one) => ({
			id: one.id,
			text: one.text
		})),
		commitments: (project?.tasks ?? []).filter((step) => !step.done).map((step) => ({
			id: step.id,
			text: step.text,
			owner: name(step.ownerId),
			due: step.due,
			status: step.status,
			fromLast: before !== void 0 && step.planId === before.id
		})).toSorted((a, b) => Number(b.fromLast) - Number(a.fromLast)),
		nextMeeting: after?.date ?? null
	};
}
function followCards(library, plan, proposals, newId) {
	const onAgenda = new Set(plan.items.map((item) => item.questionId));
	const ofProject = new Set(library.questions.filter((one) => one.projectId === plan.projectId).map((one) => one.id));
	const known = (name) => personNamed(library, name)?.name ?? name.trim();
	const steps = new Set(library.projects.find((one) => one.id === plan.projectId)?.tasks.map((step) => step.id));
	const blank = {
		id: "",
		stepId: null,
		status: null,
		fields: {
			object: "",
			hypothesis: "",
			success: "",
			deliverables: "",
			criteria: ""
		},
		state: "proposed",
		text: "",
		questionId: null,
		owner: "",
		date: null,
		time: null,
		questions: [],
		people: [],
		source: "",
		made: "",
		decidedBy: "",
		decidedAt: ""
	};
	const cards = [];
	const seen = /* @__PURE__ */ new Set();
	for (const proposal of proposals) {
		const read = followProposalSchema.safeParse(proposal);
		if (!read.success) continue;
		const one = read.data;
		let card;
		switch (one.kind) {
			case "outcome":
				card = onAgenda.has(one.question) ? {
					...blank,
					kind: "outcome",
					questionId: one.question
				} : void 0;
				break;
			case "answer":
				card = ofProject.has(one.question) ? {
					...blank,
					kind: "answer",
					questionId: one.question
				} : void 0;
				break;
			case "todo":
				card = {
					...blank,
					kind: "todo",
					owner: known(one.owner),
					date: one.due
				};
				break;
			case "status":
				card = steps.has(one.step) ? {
					...blank,
					kind: "status",
					stepId: one.step,
					status: one.status,
					text: one.status === "renegotiated" ? one.text.trim() : "",
					date: one.status === "renegotiated" ? one.due : null
				} : void 0;
				break;
			case "decision":
				card = {
					...blank,
					kind: "decision"
				};
				break;
			case "charter": {
				const { object, hypothesis, success, deliverables, criteria } = one;
				card = [
					object,
					hypothesis,
					success,
					deliverables,
					criteria
				].some((each) => each.trim() !== "") ? {
					...blank,
					kind: "charter",
					fields: {
						object,
						hypothesis,
						success,
						deliverables,
						criteria
					},
					date: one.decisionDay
				} : void 0;
				break;
			}
			case "meeting":
				card = {
					...blank,
					kind: "meeting",
					date: one.date,
					time: one.date === null ? null : one.time,
					questions: [...new Set(one.questions)].filter((id) => ofProject.has(id)),
					people: one.people.map((each) => ({
						name: known(each.name),
						role: each.role.trim()
					})).filter((each) => each.name !== "")
				};
				break;
			case "post": card = {
				...blank,
				kind: "post"
			};
		}
		if (card === void 0) continue;
		if (one.kind === "meeting") card.text = one.title.slice(0, 5e3);
		else if (one.kind !== "status" && one.kind !== "charter") card.text = one.text.slice(0, 5e3);
		card.source = one.source.trim();
		const same = JSON.stringify([
			card.kind,
			card.questionId,
			card.stepId,
			card.text
		]);
		if (!seen.has(same)) {
			seen.add(same);
			cards.push({
				...card,
				id: newId()
			});
		}
	}
	return cards.slice(0, 60);
}
// app/common/sri-due.ts
var meetingsTopic = "Meetings";
var effectAfter = {
	"plan-meeting": "meetings-thread",
	"plan-link": "meetings-thread",
	"plan-sprint": "meetings-thread",
	ask: "topic-thread"
};
function effectsOf(action, library) {
	if (action.type === "plan-meeting" || action.type === "plan-link" || action.type === "plan-sprint") return [{
		what: effectAfter[action.type],
		about: action.projectId
	}];
	if (action.type === "ask" && action.projectId !== null) {
		const made = library.questions.at(-1);
		return made && made.threads.length === 0 ? [{
			what: "topic-thread",
			about: made.id
		}] : [];
	}
	return [];
}
function effectProject(library, effect) {
	if (effect.what === "meetings-thread") return library.projects.some((one) => one.id === effect.about) ? effect.about : void 0;
	if (effect.what === "topic-thread") return library.questions.find((one) => one.id === effect.about)?.projectId ?? void 0;
	return library.plans.find((one) => one.id === effect.about)?.projectId;
}
function effectOpen(library, effect, now) {
	switch (effect.what) {
		case "meetings-thread": {
			const project = library.projects.find((one) => one.id === effect.about);
			return project !== void 0 && zulipChannel(project.channel) !== void 0 && zulipTopic(project.meetings) === void 0;
		}
		case "topic-thread": {
			const question = library.questions.find((one) => one.id === effect.about);
			const project = library.projects.find((one) => one.id === question?.projectId);
			return question !== void 0 && question.threads.length === 0 && zulipChannel(project?.channel ?? "") !== void 0;
		}
		case "memo-reminder": {
			const plan = library.plans.find((one) => one.id === effect.about);
			const due = plan && memoDue(plan);
			const times = plan && planTimes(plan);
			return plan !== void 0 && due !== void 0 && times !== void 0 && !plan.held && plan.memo === null && plan.reminded === "" && now.getTime() < times.start.getTime();
		}
		case "proposals-ready": {
			const plan = library.plans.find((one) => one.id === effect.about);
			return plan !== void 0 && plan.follow !== null && !plan.follow.announced && plan.follow.cards.some((card) => card.state === "proposed");
		}
		case "calendar": {
			const plan = library.plans.find((one) => one.id === effect.about);
			return plan !== void 0 && plan.event === null && !plan.held;
		}
	}
}
function effectPost(library, effect, now) {
	if (!effectOpen(library, effect, now)) return;
	const me = library.people.find((one) => one.id === library.me);
	switch (effect.what) {
		case "meetings-thread": {
			const project = library.projects.find((one) => one.id === effect.about);
			return {
				to: "channel",
				channel: zulipChannel(project.channel),
				topic: meetingsTopic,
				content: `**The meetings of ${project.title}** are posted in this thread from ${workspaceName}: each as it is planned, and what it came to once it was held.`
			};
		}
		case "topic-thread": {
			const question = library.questions.find((one) => one.id === effect.about);
			const project = library.projects.find((one) => one.id === question.projectId);
			return {
				to: "channel",
				channel: zulipChannel(project.channel),
				topic: question.text.slice(0, 60).trim(),
				content: `**${question.text}**\n${question.detail.trim() === "" ? `A topic of ${project.title}, opened in ${workspaceName}${me === void 0 ? "" : ` by ${me.name}`}.` : question.detail.trim()}`
			};
		}
		case "memo-reminder": {
			const plan = library.plans.find((one) => one.id === effect.about);
			if (me === void 0 || plan.ownerId !== me.id || plan.scheduled !== null || now.getTime() < memoDue(plan).getTime()) return;
			return {
				to: "people",
				...memoReminder(library, plan, me.id, false)
			};
		}
		case "proposals-ready": {
			const plan = library.plans.find((one) => one.id === effect.about);
			const channel = zulipChannel(library.projects.find((one) => one.id === plan.projectId)?.channel ?? "");
			const topic = zulipTopic(plan.thread);
			if (me === void 0 || plan.ownerId !== me.id || !plan.follow || !channel || topic === void 0) return;
			const open = plan.follow.cards.filter((card) => card.state === "proposed");
			const counts = Object.keys(sriFollowKinds).flatMap((kind) => {
				const many = open.filter((card) => card.kind === kind).length;
				return many === 0 ? [] : [`${many} × ${sriFollowKinds[kind].toLowerCase()}`];
			}).join(", ");
			return {
				to: "channel",
				channel,
				topic,
				content: `**Proposals for what follows from this meeting are ready** in ${workspaceName}, on the meeting's page (Meetings, then ${plan.title}): ${counts}. They were drafted by a model from ${plan.follow.from}; nothing is done until someone says yes to each.`
			};
		}
		case "calendar": return;
	}
}
function memoReminder(library, plan, me, ahead) {
	const project = library.projects.find((one) => one.id === plan.projectId);
	const name = library.people.find((one) => one.id === me)?.name ?? "";
	return {
		people: (project?.members ?? []).flatMap((member) => {
			const person = library.people.find((one) => one.id === member.personId);
			return person && person.id !== me && person.zulipId !== null && member.as !== "observer" ? [person] : [];
		}),
		content: [
			`The weekly memo for **${project?.title ?? "the project"}** is due: its checkpoint **${plan.title}** is on ${plan.date ?? ""} at ${plan.time ?? ""}${plan.zone === "" ? "" : ` (${zonePlace(plan.zone)} time)`}${ahead ? "." : ", and nobody has written the memo yet."}`,
			"It is three to five lines in all: current state, what changed, blockers, next week's to-dos.",
			`Write it in ${workspaceName}, on that meeting's page (Meetings, then ${plan.title}). ${ahead ? `This reminder was scheduled by the app for ${name}, whose meeting it is; if the memo has been written since, nothing is needed.` : `This reminder is sent by the app for ${name}, whose meeting it is.`}`
		].join("\n")
	};
}
function effectDone(library, effect, post, message) {
	const link = post.to === "channel" ? zulipTopicLink(post.channel, post.topic, message) : "";
	switch (effect.what) {
		case "meetings-thread": return {
			type: "project-meetings",
			id: effect.about,
			thread: link
		};
		case "topic-thread": {
			const question = library.questions.find((one) => one.id === effect.about);
			return question && question.threads.length === 0 ? {
				type: "save-question",
				id: question.id,
				text: question.text,
				detail: question.detail,
				projectId: question.projectId,
				askedBy: question.askedBy,
				threads: [link]
			} : void 0;
		}
		case "memo-reminder": return {
			type: "plan-reminded",
			id: effect.about
		};
		case "proposals-ready": return {
			type: "follow-announced",
			id: effect.about
		};
		case "calendar": return;
	}
}
function owedFor(library, now) {
	const me = library.people.find((one) => one.id === library.me);
	return me?.zulipId === null || me === void 0 ? [] : library.projects.flatMap((project) => project.members.some((member) => member.personId === me.id && member.as === "observer") ? [] : project.owed.filter((one) => one.for === me.zulipId && one.what !== "memo-reminder" && effectOpen(library, one, now)));
}
function memoReminders(library, now) {
	return library.plans.filter((plan) => {
		const due = memoDue(plan);
		return plan.ownerId !== null && plan.ownerId === library.me && due !== void 0 && now.getTime() >= due.getTime() && effectOpen(library, {
			what: "memo-reminder",
			about: plan.id
		}, now);
	});
}
function unownedProposals(library, now) {
	return library.plans.filter((plan) => plan.ownerId === null && effectOpen(library, {
		what: "proposals-ready",
		about: plan.id
	}, now));
}
function dueNow(library, now) {
	const owed = owedFor(library, now);
	const due = owed.map((one) => ({
		what: one.what,
		about: one.about,
		owed: one
	}));
	for (const plan of library.plans) for (const what of ["proposals-ready"]) {
		const effect = {
			what,
			about: plan.id
		};
		if (effectPost(library, effect, now) !== void 0 && !owed.some((one) => one.what === what && one.about === plan.id)) due.push({
			...effect,
			owed: void 0
		});
	}
	return due;
}
function planEventOf(library, plan) {
	return {
		title: planName(library, plan),
		description: [
			planAgenda(library, plan),
			"",
			planMarkdown(library, plan).replaceAll("**", ""),
			...plan.thread === "" ? [] : ["", `Thread: ${plan.thread}`]
		].join("\n"),
		attendees: planInvited(library, plan).addresses
	};
}
// app/common/sri-share.ts
var whoSchema = object({
	z: number().int().positive().nullable().catch(null),
	n: string().catch("")
});
var shareKey = (kind, id) => `${kind}/${id}`;
function splitKey(key) {
	const at = key.indexOf("/");
	return {
		kind: key.slice(0, at),
		id: key.slice(at + 1)
	};
}
function sharedDocs(library, projectId) {
	const docs = /* @__PURE__ */ new Map();
	const project = library.projects.find((one) => one.id === projectId);
	if (!project) return docs;
	const who = (id) => {
		const person = library.people.find((one) => one.id === id);
		return person ? {
			z: person.zulipId,
			n: person.name
		} : null;
	};
	const named = new Set(project.members.map((one) => one.personId));
	docs.set(shareKey("project", project.id), {
		title: project.title,
		description: project.description,
		notes: project.notes,
		tasks: project.tasks.map(({ ownerId, ...task }) => {
			if (ownerId !== null) named.add(ownerId);
			return {
				...task,
				owner: who(ownerId)
			};
		}),
		channel: project.channel,
		meetings: project.meetings,
		links: project.links,
		owed: project.owed,
		seats: project.members.flatMap((member) => {
			const person = who(member.personId);
			return person && member.as !== "" ? [{
				who: person,
				as: member.as
			}] : [];
		}),
		createdAt: project.createdAt
	});
	const questions = /* @__PURE__ */ new Set();
	for (const question of library.questions) if (question.projectId === project.id) {
		const { id, projectId: _, ...body } = question;
		questions.add(id);
		docs.set(shareKey("question", id), body);
	}
	for (const answer of library.answers) if (questions.has(answer.questionId)) {
		const { id, paperId: _, ...body } = answer;
		docs.set(shareKey("answer", id), body);
	}
	for (const plan of library.plans) {
		if (plan.projectId !== project.id) continue;
		const { id, projectId: _, people, items, event, reading, ownerId, ...rest } = plan;
		if (ownerId !== null) named.add(ownerId);
		for (const one of people) named.add(one.personId);
		docs.set(shareKey("plan", id), {
			...rest,
			owner: who(ownerId),
			people: people.flatMap((one) => {
				const person = who(one.personId);
				return person ? [{
					who: person,
					role: one.role
				}] : [];
			}),
			items: items.map(({ ownerId, ...item }) => {
				if (ownerId !== null) named.add(ownerId);
				return {
					...item,
					owner: who(ownerId)
				};
			}),
			event: event === null ? null : {
				...event,
				by: who(event.by)
			},
			reading: reading.map(({ paperId, ...one }) => ({
				...one,
				...paperId !== null && library.papers.some((paper) => paper.id === paperId && !paper.ofAnswer && paperProjects(paper).includes(project.id)) && { paper: paperId }
			}))
		});
	}
	for (const paper of library.papers) if (!paper.ofAnswer && paperProjects(paper).includes(project.id)) docs.set(shareKey("paper", paper.id), {
		title: paper.title,
		fileName: paper.fileName,
		size: paper.size,
		tags: paper.tags,
		kind: paper.kind,
		description: paper.description,
		by: paper.by,
		sha256: paper.sha256,
		createdAt: paper.createdAt
	});
	for (const person of library.people) if (named.has(person.id) && person.zulipId !== null) docs.set(shareKey("person", String(person.zulipId)), {
		name: person.name,
		google: person.google
	});
	return docs;
}
function plain(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function same$1(a, b) {
	if (a === b) return true;
	if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((item, at) => same$1(item, b[at]));
	if (plain(a) && plain(b)) return [.../* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => same$1(a[key], b[key]));
	return false;
}
function identity(item) {
	if (!plain(item)) return;
	if (typeof item.id === "string") return item.id;
	if (typeof item.questionId === "string") return item.questionId;
	if (typeof item.at === "string" && typeof item.status === "string") return `${item.at}/${String(item.by)}/${item.status}`;
	const who = whoSchema.safeParse(item.who);
	return who.success ? String(who.data.z ?? who.data.n) : void 0;
}
function commonLines(a, b) {
	let head = 0;
	while (head < a.length && head < b.length && a[head] === b[head]) head++;
	let tail = 0;
	while (tail < a.length - head && tail < b.length - head && a.at(-1 - tail) === b.at(-1 - tail)) tail++;
	const pairs = [];
	for (let at = 0; at < head; at++) pairs.push([at, at]);
	const rows = a.length - head - tail;
	const columns = b.length - head - tail;
	if (rows > 0 && columns > 0 && rows * columns <= 4e6) {
		const width = columns + 1;
		const longest = new Uint16Array((rows + 1) * width);
		for (let row = rows - 1; row >= 0; row--) for (let column = columns - 1; column >= 0; column--) longest[row * width + column] = a[head + row] === b[head + column] ? longest[(row + 1) * width + column + 1] + 1 : Math.max(longest[(row + 1) * width + column], longest[row * width + column + 1]);
		let row = 0;
		let column = 0;
		while (row < rows && column < columns) if (a[head + row] === b[head + column]) {
			pairs.push([head + row, head + column]);
			row++;
			column++;
		} else if (longest[(row + 1) * width + column] >= longest[row * width + column + 1]) row++;
		else column++;
	}
	for (let at = tail; at > 0; at--) pairs.push([a.length - at, b.length - at]);
	return pairs;
}
var sameLines = (a, b) => a.length === b.length && a.every((line, at) => line === b[at]);
var startsWith = (lines, start) => sameLines(lines.slice(0, start.length), start);
var endsWith = (lines, end) => end.length <= lines.length && sameLines(lines.slice(lines.length - end.length), end);
function bothChanged(base, local, server) {
	if (sameLines(local, server)) return local;
	if (base.length > 0) {
		if (startsWith(server, base)) return [...local, ...server.slice(base.length)];
		if (endsWith(server, base)) return [...server.slice(0, server.length - base.length), ...local];
		if (startsWith(local, base)) return [...server, ...local.slice(base.length)];
		if (endsWith(local, base)) return [...local.slice(0, local.length - base.length), ...server];
	}
	return [...server, ...local];
}
function mergeText(base, local, server) {
	if (local === base || local === server) return server;
	if (server === base) return local;
	const from = base.split("\n");
	const here = local.split("\n");
	const there = server.split("\n");
	const inLocal = new Map(commonLines(from, here));
	const inServer = new Map(commonLines(from, there));
	const merged = [];
	let b = 0;
	let l = 0;
	let s = 0;
	const stretch = (toBase, toLocal, toServer) => {
		const was = from.slice(b, toBase);
		const mine = here.slice(l, toLocal);
		const theirs = there.slice(s, toServer);
		if (sameLines(mine, was)) merged.push(...theirs);
		else if (sameLines(theirs, was)) merged.push(...mine);
		else merged.push(...bothChanged(was, mine, theirs));
	};
	for (let at = 0; at < from.length; at++) {
		const atLocal = inLocal.get(at);
		const atServer = inServer.get(at);
		if (atLocal !== void 0 && atServer !== void 0) {
			stretch(at, atLocal, atServer);
			merged.push(from[at]);
			b = at + 1;
			l = atLocal + 1;
			s = atServer + 1;
		}
	}
	stretch(from.length, here.length, there.length);
	return merged.join("\n");
}
function withUnknown(base, local) {
	if (plain(base) && plain(local)) {
		const whole = { ...local };
		for (const [key, value] of Object.entries(base)) whole[key] = key in local ? withUnknown(value, local[key]) : value;
		return whole;
	}
	if (Array.isArray(base) && Array.isArray(local)) {
		const was = /* @__PURE__ */ new Map();
		for (const item of base) {
			const id = identity(item);
			if (id !== void 0) was.set(id, item);
		}
		return local.map((item) => {
			const id = identity(item);
			return id !== void 0 && was.has(id) ? withUnknown(was.get(id), item) : item;
		});
	}
	return local;
}
function merge3(base, local, server) {
	if (same$1(local, base)) return server;
	if (same$1(server, base) || same$1(local, server)) return local;
	if (typeof local === "string" && typeof server === "string" && (base === void 0 || typeof base === "string") && [
		base ?? "",
		local,
		server
	].some((text) => text.includes("\n"))) return mergeText(base ?? "", local, server);
	if (plain(local) && plain(server)) {
		const from = plain(base) ? base : {};
		const merged = {};
		for (const key of /* @__PURE__ */ new Set([...Object.keys(server), ...Object.keys(local)])) {
			const value = merge3(from[key], local[key], server[key]);
			if (value !== void 0) merged[key] = value;
		}
		return merged;
	}
	if (Array.isArray(local) && Array.isArray(server)) {
		const from = Array.isArray(base) ? base : [];
		const all = [
			...from,
			...local,
			...server
		];
		if (all.every((item) => identity(item) !== void 0)) {
			const find = (list, id) => list.find((item) => identity(item) === id);
			return [...new Set([...server, ...local].map((item) => identity(item)))].flatMap((id) => {
				const value = merge3(find(from, id), find(local, id), find(server, id));
				return value === void 0 ? [] : [value];
			});
		}
		if (all.every((item) => typeof item !== "object" || item === null)) {
			const added = local.filter((item) => !from.includes(item));
			const removed = new Set(from.filter((item) => !local.includes(item)));
			return [.../* @__PURE__ */ new Set([...server.filter((item) => !removed.has(item)), ...added])];
		}
	}
	return server;
}
function personOf(library, who) {
	const read = whoSchema.safeParse(who);
	if (!read.success || read.data.z === null && read.data.n.trim() === "") return;
	const { z: zulipId, n } = read.data;
	const name = n.trim().slice(0, 120);
	let person = zulipId === null ? void 0 : library.people.find((one) => one.zulipId === zulipId);
	person ??= library.people.find((one) => (zulipId === null || one.zulipId === null) && one.name.toLowerCase() === name.toLowerCase());
	if (!person) {
		person = {
			id: crypto.randomUUID(),
			name: name === "" ? `Zulip account ${zulipId}` : name,
			zulipId,
			google: ""
		};
		library.people.push(person);
	} else if (person.zulipId === null && zulipId !== null) person.zulipId = zulipId;
	return person;
}
var shareKinds = /* @__PURE__ */ new Set([
	"project",
	"question",
	"answer",
	"plan",
	"person",
	"paper",
	"space",
	"event",
	"sprint",
	"held",
	"transcript",
	"transcript-shared",
	"request"
]);
function forgetProject(library, projectId) {
	library.projects = library.projects.filter((one) => one.id !== projectId);
	library.plans = library.plans.filter((one) => one.projectId !== projectId);
	const topics = new Set(library.questions.filter((one) => one.projectId === projectId).map((one) => one.id));
	library.questions = library.questions.filter((one) => !topics.has(one.id));
	const files = new Set(library.answers.filter((one) => topics.has(one.questionId)).flatMap((one) => one.paperId === null ? [] : [one.paperId]));
	library.answers = library.answers.filter((one) => !topics.has(one.questionId));
	library.papers = library.papers.filter((one) => !(one.ofAnswer && files.has(one.id)));
	for (const paper of [...library.papers]) unshare(library, paper.id, projectId);
}
function unshare(library, id, projectId) {
	const paper = library.papers.find((one) => one.id === id);
	if (!paper || !paperProjects(paper).includes(projectId)) return false;
	paper.shares = paper.shares.filter((one) => one !== projectId);
	if (paper.projectId === projectId) paper.projectId = paper.shares.shift() ?? null;
	offReading(library, id, projectId);
	if (paper.origin !== "shared" || paper.projectId !== null) return false;
	library.papers = library.papers.filter((one) => one.id !== id);
	for (const answer of library.answers) if (answer.paperId === id) answer.paperId = null;
	offReading(library, id);
	return true;
}
function offReading(library, id, projectId) {
	for (const plan of library.plans) if (projectId === void 0 || plan.projectId === projectId) plan.reading = plan.reading.flatMap((one) => one.paperId === id ? one.url === "" ? [] : [{
		...one,
		paperId: null
	}] : [one]);
}
function put(items, item) {
	const at = items.findIndex((one) => one.id === item.id);
	if (at === -1) items.push(item);
	else items[at] = item;
}
function applyDocs(library, projectId, docs, members) {
	const ordered = [...docs].toSorted(([a], [b]) => {
		const rank = [
			"project",
			"person",
			"paper",
			"question",
			"answer",
			"plan"
		];
		return rank.indexOf(splitKey(a).kind) - rank.indexOf(splitKey(b).kind);
	});
	for (const [key, body] of ordered) {
		const { kind, id } = splitKey(key);
		switch (kind) {
			case "project": {
				const known = library.projects.find((one) => one.id === projectId);
				const tasks = array(looseObject({ owner: unknown().optional() })).catch([]).parse(body?.tasks);
				const read = sriProjectSchema.safeParse({
					openedAt: null,
					createdAt: (/* @__PURE__ */ new Date()).toISOString(),
					...known && {
						meetings: known.meetings,
						links: known.links,
						owed: known.owed
					},
					...body,
					tasks: tasks.map(({ owner, ...task }) => ({
						...task,
						ownerId: personOf(library, owner)?.id ?? null
					})),
					id: projectId,
					members: known?.members ?? [],
					shared: true,
					left: false,
					channelPeople: known?.channelPeople ?? [],
					...known && { openedAt: known.openedAt }
				});
				if (body !== void 0 && id === projectId && read.success) {
					const urls = /* @__PURE__ */ new Set();
					read.data.links = read.data.links.filter((link) => {
						const first = !urls.has(link.url);
						urls.add(link.url);
						return first;
					});
					put(library.projects, read.data);
				}
				break;
			}
			case "person": {
				const person = personOf(library, {
					z: Number(id),
					n: body?.name
				});
				const google = union([literal(""), email().max(200)]).safeParse(body?.google);
				if (person && body !== void 0 && google.success) {
					person.google = google.data.toLowerCase();
					if (typeof body.name === "string" && body.name.trim() !== "") person.name = body.name.trim().slice(0, 120);
				}
				break;
			}
			case "question": {
				if (body === void 0) {
					library.questions = library.questions.filter((one) => one.id !== id || one.projectId !== projectId);
					break;
				}
				const read = sriQuestionSchema.safeParse({
					...body,
					id,
					projectId
				});
				if (read.success) put(library.questions, read.data);
				break;
			}
			case "answer": {
				const known = library.answers.find((one) => one.id === id);
				if (body === void 0) {
					library.answers = library.answers.filter((one) => one.id !== id);
					break;
				}
				const read = sriAnswerSchema.safeParse({
					...body,
					id,
					paperId: known?.paperId ?? null
				});
				if (read.success && library.questions.some((one) => one.id === read.data.questionId && one.projectId === projectId)) put(library.answers, read.data);
				break;
			}
			case "plan": {
				if (body === void 0) {
					library.plans = library.plans.filter((one) => one.id !== id || one.projectId !== projectId);
					break;
				}
				const people = array(object({
					who: unknown().optional(),
					role: string().catch("")
				})).catch([]).parse(body.people);
				const items = array(looseObject({ owner: unknown().optional() })).catch([]).parse(body.items);
				const event = looseObject({ by: unknown().optional() }).nullable().catch(null).parse(body.event);
				const here = library.plans.find((one) => one.id === id);
				const reading = array(looseObject({ id: string() })).catch([]).parse(body.reading);
				const follow = looseObject({
					cards: array(unknown()).catch([]),
					by: string().catch(""),
					from: string().catch("")
				}).nullable().catch(null).parse(body.follow);
				const read = sriPlanSchema.safeParse({
					...here && {
						objectives: here.objectives,
						place: here.place,
						scheduled: here.scheduled
					},
					...body,
					reminded: [here?.reminded, body.reminded].filter((one) => typeof one === "string" && one !== "").toSorted().at(-1) ?? "",
					id,
					projectId,
					ownerId: personOf(library, body.owner)?.id ?? null,
					follow: follow === null ? null : {
						...follow,
						by: follow.by.slice(0, 120),
						from: follow.from.slice(0, 300),
						cards: follow.cards.filter((card) => sriFollowCardSchema.safeParse(card).success).slice(0, 80)
					},
					reading: reading.map((one) => ({
						...one,
						paperId: here?.reading.find((mine) => mine.id === one.id)?.paperId ?? (typeof one.paper === "string" && library.papers.some((paper) => paper.id === one.paper) ? one.paper : null)
					})),
					people: people.flatMap((one) => {
						const person = personOf(library, one.who);
						return person ? [{
							personId: person.id,
							role: one.role
						}] : [];
					}),
					items: items.map(({ owner, ...item }) => ({
						...item,
						ownerId: personOf(library, owner)?.id ?? null
					})),
					event: event === null ? null : {
						...event,
						by: personOf(library, event.by)?.id ?? null
					}
				});
				if (read.success) put(library.plans, read.data);
				break;
			}
			case "paper": {
				const known = library.papers.find((one) => one.id === id);
				if (body === void 0) {
					if (known) unshare(library, known.id, projectId);
					break;
				}
				const read = sriPaperSchema.safeParse({
					openedAt: null,
					...body,
					id,
					projectId: known?.projectId ?? projectId,
					shares: [.../* @__PURE__ */ new Set([...known?.shares ?? [], ...known && known.projectId !== null ? [projectId] : []])].filter((one) => one !== (known?.projectId ?? projectId)),
					ofAnswer: false,
					here: known?.here ?? false,
					origin: known?.origin ?? "shared",
					...known && { openedAt: known.openedAt },
					...known && known.sha256 !== "" && body.sha256 === "" && { sha256: known.sha256 }
				});
				if (read.success && read.data.fileName.startsWith(`${id}.`)) put(library.papers, read.data);
				break;
			}
		}
	}
	const project = library.projects.find((one) => one.id === projectId);
	if (project && members) {
		const had = new Map(project.members.map((one) => [one.personId, one.as]));
		project.members = members.flatMap((member) => {
			const person = personOf(library, {
				z: member.user_id,
				n: ""
			});
			return person ? [{
				personId: person.id,
				role: member.role,
				as: member.role === "owner" ? "" : had.get(person.id) ?? ""
			}] : [];
		});
	}
	const seats = array(object({
		who: unknown(),
		as: _enum(["lead", "observer"])
	})).safeParse(docs.get(shareKey("project", projectId))?.seats);
	if (project && seats.success) {
		let led = false;
		const said = new Map(seats.data.flatMap((seat) => {
			const person = personOf(library, seat.who);
			if (!person || seat.as === "lead" && led) return [];
			led ||= seat.as === "lead";
			return [[person.id, seat.as]];
		}));
		for (const member of project.members) member.as = member.role === "owner" ? "" : said.get(member.personId) ?? "";
	}
	const questions = new Map(library.questions.map((one) => [one.id, one.projectId]));
	library.answers = library.answers.filter((one) => questions.has(one.questionId));
	for (const plan of library.plans) plan.items = plan.items.filter((item) => questions.get(item.questionId) === plan.projectId);
}
var spaceBothWays = /* @__PURE__ */ new Set([
	"event",
	"sprint",
	"question",
	"answer",
	"paper"
]);
var partLength = 15e4;
var parts = (text) => Array.from({ length: Math.ceil(text.length / partLength) }, (_, at) => text.slice(at * partLength, (at + 1) * partLength));
var docId = (id) => id.replaceAll(/[^\w.:\-]/gv, "_").slice(0, 60);
function spaceDocs(library, held, seenAt) {
	const docs = /* @__PURE__ */ new Map();
	const { space, see, act, approve } = library.agents;
	if (space === null || !see) return docs;
	const me = library.people.find((one) => one.id === library.me);
	docs.set(shareKey("space", space), {
		of: me?.zulipId ?? null,
		name: me?.name ?? "",
		act,
		approve,
		seenAt
	});
	for (const { id, ...event } of library.events) docs.set(shareKey("event", id), event);
	if (library.schedule?.sprint) docs.set(shareKey("sprint", "sprint"), { ...library.schedule.sprint });
	const loose = /* @__PURE__ */ new Set();
	for (const question of library.questions) if (question.projectId === null) {
		const { id, projectId: _, ...body } = question;
		loose.add(id);
		docs.set(shareKey("question", id), body);
	}
	for (const answer of library.answers) if (loose.has(answer.questionId)) {
		const { id, paperId: _, ...body } = answer;
		docs.set(shareKey("answer", id), body);
	}
	for (const { id, openedAt: _, ...paper } of library.papers) docs.set(shareKey("paper", id), {
		...paper,
		answerId: library.answers.find((answer) => answer.paperId === id)?.id ?? null
	});
	for (const meeting of held) {
		const { id, transcript, transcriptShared, ...rest } = meeting;
		const said = parts(transcript);
		const shared = parts(transcriptShared ?? "");
		docs.set(shareKey("held", docId(id)), {
			...rest,
			meeting: id,
			transcriptParts: said.length,
			transcriptSharedParts: transcriptShared === null ? null : shared.length
		});
		for (const [at, text] of said.entries()) docs.set(shareKey("transcript", `${docId(id)}.${at + 1}`), {
			meeting: id,
			part: at + 1,
			of: said.length,
			text
		});
		for (const [at, text] of shared.entries()) docs.set(shareKey("transcript-shared", `${docId(id)}.${at + 1}`), {
			meeting: id,
			part: at + 1,
			of: shared.length,
			text
		});
	}
	return docs;
}
function applySpaceDocs(library, docs, agent = false) {
	const ordered = [...docs].toSorted(([a], [b]) => {
		const rank = [
			"event",
			"sprint",
			"paper",
			"question",
			"answer"
		];
		return rank.indexOf(splitKey(a).kind) - rank.indexOf(splitKey(b).kind);
	});
	for (const [key, body] of ordered) {
		const { kind, id } = splitKey(key);
		switch (kind) {
			case "event": {
				if (body === void 0) {
					library.events = library.events.filter((one) => one.id !== id);
					break;
				}
				const read = sriEventSchema.safeParse({
					...body,
					id
				});
				if (read.success) put(library.events, read.data);
				break;
			}
			case "sprint": {
				const read = sriScheduleSchema.safeParse({
					event: null,
					sprint: body ?? null,
					dismissed: library.schedule?.dismissed ?? false
				});
				if (read.success) library.schedule = read.data;
				break;
			}
			case "paper": {
				const known = library.papers.find((one) => one.id === id);
				if (agent) {
					const read = sriPaperSchema.safeParse({
						openedAt: null,
						...body,
						id
					});
					if (body === void 0) library.papers = library.papers.filter((one) => one.id !== id);
					else if (read.success) put(library.papers, {
						...read.data,
						openedAt: known?.openedAt ?? null
					});
					break;
				}
				if (!known || body === void 0) break;
				const read = sriPaperSchema.safeParse({
					...known,
					title: body.title,
					tags: body.tags,
					kind: body.kind,
					description: body.description,
					projectId: library.projects.some((one) => one.id === body.projectId) ? body.projectId : null
				});
				if (read.success) {
					const filed = read.data;
					filed.shares = filed.shares.filter((one) => one !== filed.projectId);
					filed.projectId ??= filed.shares.shift() ?? null;
					if (filed.origin === "shared" && filed.projectId === null) {
						library.papers = library.papers.filter((one) => one.id !== id);
						offReading(library, id);
					} else {
						put(library.papers, filed);
						if (known?.projectId != null && !paperProjects(filed).includes(known.projectId)) offReading(library, id, known.projectId);
					}
				}
				break;
			}
			case "question": {
				const known = library.questions.find((one) => one.id === id);
				if (known && known.projectId !== null) break;
				if (body === void 0) {
					library.questions = library.questions.filter((one) => one.id !== id);
					break;
				}
				const read = sriQuestionSchema.safeParse({
					...body,
					id,
					projectId: null
				});
				if (read.success) put(library.questions, read.data);
				break;
			}
			case "answer": {
				const known = library.answers.find((one) => one.id === id);
				if (body === void 0) {
					if (library.questions.find((one) => one.id === known?.questionId)?.projectId === null) library.answers = library.answers.filter((one) => one.id !== id);
					break;
				}
				const read = sriAnswerSchema.safeParse({
					...body,
					id,
					paperId: known?.paperId ?? null
				});
				if (read.success && library.questions.some((one) => one.id === read.data.questionId && one.projectId === null)) put(library.answers, read.data);
				break;
			}
		}
	}
	const questions = new Set(library.questions.map((one) => one.id));
	library.answers = library.answers.filter((one) => questions.has(one.questionId));
}
var heldApprovals = /* @__PURE__ */ new Set([
	"approve",
	"drive",
	"collection"
]);
var agentRequestSchema = object({
	do: string().max(40),
	about: string().max(300).default(""),
	by: string().max(80).default(""),
	args: record(string(), unknown()).default({}),
	state: _enum([
		"asked",
		"done",
		"failed",
		"refused"
	]).default("asked"),
	askedAt: string().max(40).default(""),
	result: string().max(2e4).default(""),
	doneAt: string().max(40).default("")
});
var role = _enum(["owner", "member"]);
var body = record(string(), unknown());
var shareListSchema = object({ projects: array(object({
	id: uuid$1(),
	role,
	rev: number().int().nonnegative()
})) });
var sharePulledSchema = object({
	rev: number().int().nonnegative(),
	role,
	members: array(object({
		user_id: number().int().positive(),
		role
	})),
	docs: array(object({
		kind: string(),
		id: string(),
		version: number().int().positive(),
		body: body.nullable(),
		updated_by: number().int().optional(),
		updated_via: string().optional()
	}))
});
var shareChangeSchema = object({
	kind: string(),
	id: string(),
	body: body.nullable(),
	base: number().int().nonnegative()
});
var sharePushedSchema = object({
	rev: number().int().nonnegative(),
	results: array(object({
		kind: string(),
		id: string(),
		accepted: boolean(),
		version: number().int().nonnegative(),
		current: body.nullable().optional()
	}))
});
discriminatedUnion("step", [
	object({ step: literal("revs") }),
	object({
		step: literal("begin"),
		id: uuid$1()
	}),
	object({
		step: literal("end"),
		id: uuid$1()
	}),
	object({
		step: literal("gone"),
		id: uuid$1()
	}),
	object({
		step: literal("pulled"),
		id: uuid$1(),
		answer: sharePulledSchema
	}),
	object({
		step: literal("pushed"),
		id: uuid$1(),
		sent: array(shareChangeSchema),
		answer: sharePushedSchema
	})
]);
// app/common/sri-round.ts
var notInProject = "a project of this name is there, and you are not in it; ask its manager to put you in";
async function putOnService(ask, step, refusal, id, noAccount) {
	const { library } = await step({ step: "revs" });
	const project = library.projects.find((one) => one.id === id);
	const me = library.people.find((one) => one.id === library.me);
	if (!project) return {
		problem: "",
		without: 0
	};
	if (me?.zulipId === null || me === void 0) return {
		problem: noAccount,
		without: 0
	};
	const made = await ask("POST", "/projects", { id });
	if (made.status !== 200 && made.status !== 409) return {
		problem: refusal(made),
		without: 0
	};
	if (made.status === 409) {
		const listed = await ask("GET", "/projects");
		const list = shareListSchema.safeParse(listed.body);
		if (listed.status !== 200 || !list.success) return {
			problem: refusal(listed),
			without: 0
		};
		if (list.data.projects.every((one) => one.id !== id)) return {
			problem: notInProject,
			without: 0
		};
	}
	const others = project.members.flatMap((member) => {
		const person = library.people.find((one) => one.id === member.personId);
		return person && person.id !== me.id ? [{
			person,
			role: member.role
		}] : [];
	});
	for (const { person, role } of others) if (person.zulipId !== null) await ask("PUT", `/projects/${id}/members/${person.zulipId}`, { role });
	await step({
		step: "begin",
		id
	});
	return {
		problem: "",
		without: others.filter((one) => one.person.zulipId === null).length
	};
}
async function memberOnService(ask, library, projectId, personId, role) {
	const person = library.people.find((one) => one.id === personId);
	if (person?.zulipId === null || person === void 0) return;
	return ask("PUT", `/projects/${projectId}/members/${person.zulipId}`, { role });
}
async function managerOnService(ask, library, projectId, personId) {
	const before = (library.projects.find((one) => one.id === projectId)?.members ?? []).filter((one) => one.role === "owner" && one.personId !== personId);
	let done = await memberOnService(ask, library, projectId, personId, "owner");
	for (const one of before) {
		if (done?.status !== 200) break;
		done = await memberOnService(ask, library, projectId, one.personId, "member") ?? {
			status: 200,
			body: void 0
		};
	}
	return done;
}
async function shareRound(ask, step, refusal, noAccount, leaving = /* @__PURE__ */ new Set()) {
	let problem = "";
	const put = [];
	const gone = [];
	const { library } = await step({ step: "revs" });
	for (const project of library.projects) if (!project.shared && !project.left) {
		const done = await putOnService(ask, step, refusal, project.id, noAccount);
		problem = done.problem === "" ? problem : done.problem;
		if (done.problem === "") put.push({
			title: project.title,
			without: done.without
		});
	}
	const listed = await ask("GET", "/projects");
	const list = shareListSchema.safeParse(listed.body);
	if (listed.status !== 200 || !list.success) return {
		problem: refusal(listed),
		put,
		gone
	};
	let at = await step({ step: "revs" });
	const mine = new Set(list.data.projects.map((one) => one.id));
	for (const id of /* @__PURE__ */ new Set([...mine, ...Object.keys(at.revs)])) {
		if (!mine.has(id)) {
			if (leaving.has(id)) continue;
			const title = at.library.projects.find((one) => one.id === id)?.title;
			at = await step({
				step: id === at.library.agents.space ? "end" : "gone",
				id
			});
			if (title !== void 0) gone.push({
				id,
				title
			});
			continue;
		}
		if (!(id in at.revs)) at = await step({
			step: "begin",
			id
		});
		const pulled = await ask("GET", `/projects/${id}?since=${at.revs[id] ?? 0}`);
		const answer = sharePulledSchema.safeParse(pulled.body);
		if (pulled.status !== 200 || !answer.success) {
			problem = refusal(pulled);
			continue;
		}
		at = await step({
			step: "pulled",
			id,
			answer: answer.data
		});
		for (let round = 0; round < 4 && at.changes.length > 0; round++) {
			const sent = at.changes;
			const pushed = await ask("POST", `/projects/${id}/docs`, { changes: sent });
			const taken = sharePushedSchema.safeParse(pushed.body);
			if (pushed.status !== 200 || !taken.success) {
				problem = refusal(pushed);
				break;
			}
			at = await step({
				step: "pushed",
				id,
				sent,
				answer: taken.data
			});
		}
	}
	return {
		problem,
		put,
		gone
	};
}
// app/main/sri-share.ts
var stateSchema = object({
	projects: record(string(), object({
		rev: number().int().nonnegative(),
		docs: record(string(), object({
			version: number().int().nonnegative(),
			body: record(string(), unknown()).nullable(),
			via: string().optional()
		}))
	})),
	answers: record(string(), record(string(), unknown())).default({})
});
var requestDays = 14;
var SriShare = class {
	held = () => [];
	store;
	agent;
	constructor(store, side = "app") {
		this.store = store;
		this.agent = side === "agent";
	}
	step(asked) {
		switch (asked.step) {
			case "revs": return {
				library: this.store.read(),
				changes: [],
				revs: this.revs()
			};
			case "begin": return {
				...this.begin(asked.id),
				revs: this.revs()
			};
			case "end": return {
				library: this.end(asked.id),
				changes: [],
				revs: this.revs()
			};
			case "gone": return {
				library: this.gone(asked.id),
				changes: [],
				revs: this.revs()
			};
			case "pulled": return {
				...this.pulled(asked.id, asked.answer),
				revs: this.revs()
			};
			case "pushed": return {
				...this.pushed(asked.id, asked.sent, asked.answer),
				revs: this.revs()
			};
		}
	}
	seen(projectId) {
		const docs = /* @__PURE__ */ new Map();
		for (const [key, doc] of Object.entries(this.read().projects[projectId]?.docs ?? {})) if (doc.body !== null) docs.set(key, {
			body: doc.body,
			via: doc.via ?? ""
		});
		return docs;
	}
	requests() {
		const state = this.read();
		const { space } = this.store.read().agents;
		const seen = space === null ? void 0 : state.projects[space];
		return Object.entries(seen?.docs ?? {}).flatMap(([key, doc]) => {
			const { kind, id } = splitKey(key);
			const read = agentRequestSchema.safeParse(doc.body);
			return kind === "request" && read.success && read.data.state === "asked" && !(key in state.answers) ? [{
				id,
				request: read.data,
				via: doc.via ?? ""
			}] : [];
		});
	}
	answer(id, request) {
		const state = this.read();
		state.answers[shareKey("request", id)] = request;
		this.write(state);
	}
	docs(library, projectId, seen) {
		if (library.agents.space !== projectId) return sharedDocs(library, projectId);
		const docs = spaceDocs(library, this.held(), (/* @__PURE__ */ new Date(Math.floor(Date.now() / 9e5) * 9e5)).toISOString());
		if (!this.agent) return docs;
		const both = /* @__PURE__ */ new Map();
		for (const [key, body] of docs) {
			const { kind } = splitKey(key);
			if (spaceBothWays.has(kind)) {
				const was = seen?.docs[key]?.body;
				both.set(key, kind === "paper" && was ? {
					...body,
					answerId: was.answerId
				} : body);
			}
		}
		return both;
	}
	get file() {
		return path.join(this.store.where(), "share.json");
	}
	read() {
		try {
			return stateSchema.parse(JSON.parse(fs.readFileSync(this.file, "utf8")));
		} catch {
			return {
				projects: {},
				answers: {}
			};
		}
	}
	write(state) {
		fs.mkdirSync(path.dirname(this.file), { recursive: true });
		const temporary = `${this.file}.tmp`;
		fs.writeFileSync(temporary, JSON.stringify(state), { mode: 384 });
		fs.renameSync(temporary, this.file);
	}
	revs() {
		return Object.fromEntries(Object.entries(this.read().projects).map(([id, seen]) => [id, seen.rev]));
	}
	begin(projectId) {
		const state = this.read();
		state.projects[projectId] ??= {
			rev: 0,
			docs: {}
		};
		this.write(state);
		const library = this.store.change((draft) => {
			const project = draft.projects.find((one) => one.id === projectId);
			if (project) {
				project.shared = true;
				project.left = false;
			}
		});
		return {
			library,
			changes: this.changes(library, projectId)
		};
	}
	forget(draft, projectId) {
		if (draft.agents.space === projectId) {
			const loose = new Set(draft.questions.filter((one) => one.projectId === null).map((one) => one.id));
			draft.agents = {
				see: false,
				act: false,
				approve: false,
				space: null,
				kept: []
			};
			draft.events = [];
			draft.schedule = null;
			draft.papers = draft.papers.flatMap((paper) => {
				const within = paperProjects(paper).filter((id) => draft.projects.some((one) => one.id === id));
				return paper.ofAnswer || within.length === 0 ? [] : [{
					...paper,
					projectId: within[0],
					shares: within.slice(1),
					here: false,
					origin: "shared"
				}];
			});
			draft.questions = draft.questions.filter((one) => !loose.has(one.id));
			draft.answers = draft.answers.filter((one) => !loose.has(one.questionId));
			return;
		}
		const questions = new Set(draft.questions.filter((one) => one.projectId === projectId).map((one) => one.id));
		draft.projects = draft.projects.filter((one) => one.id !== projectId);
		draft.plans = draft.plans.filter((one) => one.projectId !== projectId);
		draft.questions = draft.questions.filter((one) => !questions.has(one.id));
		draft.answers = draft.answers.filter((one) => !questions.has(one.questionId));
	}
	end(projectId) {
		const state = this.read();
		delete state.projects[projectId];
		this.write(state);
		return this.store.change((draft) => {
			if (this.agent) {
				this.forget(draft, projectId);
				return;
			}
			const project = draft.projects.find((one) => one.id === projectId);
			if (project) {
				project.shared = false;
				project.left = true;
			}
		});
	}
	gone(projectId) {
		const state = this.read();
		delete state.projects[projectId];
		this.write(state);
		const library = this.store.read();
		if (library.agents.space === projectId || library.projects.every((one) => one.id !== projectId)) return library;
		if (this.agent) return this.store.change((draft) => {
			forgetProject(draft, projectId);
		});
		try {
			const folder = path.join(path.dirname(this.file), "removed");
			fs.mkdirSync(folder, { recursive: true });
			fs.writeFileSync(path.join(folder, `${(/* @__PURE__ */ new Date()).toISOString().replaceAll(":", "")}-${projectId}.json`), JSON.stringify(Object.fromEntries(sharedDocs(library, projectId))), { mode: 384 });
			for (const old of fs.readdirSync(folder).toSorted().slice(0, -20)) fs.rmSync(path.join(folder, old), { force: true });
		} catch {}
		return this.store.change((draft) => {
			forgetProject(draft, projectId);
		});
	}
	changes(library, projectId) {
		const seen = this.read().projects[projectId];
		if (!seen) return [];
		const here = this.docs(library, projectId, seen);
		const space = library.agents.space === projectId;
		if (here.size === 0 && !(this.agent && space)) return [];
		const { answers } = this.read();
		return [.../* @__PURE__ */ new Set([...here.keys(), ...Object.keys(seen.docs)])].flatMap((key) => {
			const local = here.get(key);
			const base = seen.docs[key];
			const { kind } = splitKey(key);
			if (this.agent) {
				const changeOnly = !local || !base?.body;
				if (space ? !spaceBothWays.has(kind) || kind === "paper" && changeOnly : kind === "person" && changeOnly) return [];
			}
			if (kind === "request") {
				const answer = answers[key];
				if (!base) return [];
				if (answer && !same$1(answer, base.body ?? void 0)) return [{
					...splitKey(key),
					body: answer,
					base: base.version
				}];
				const done = agentRequestSchema.safeParse(base.body);
				return done.success && done.data.doneAt !== "" && Date.parse(done.data.doneAt) < Date.now() - requestDays * 864e5 ? [{
					...splitKey(key),
					body: null,
					base: base.version
				}] : [];
			}
			const mine = this.agent && local && base?.body ? withUnknown(base.body, local) : local;
			if (same$1(mine, base?.body ?? void 0)) return [];
			if (local === void 0 && !shareKinds.has(splitKey(key).kind)) return [];
			return [{
				...splitKey(key),
				body: mine ?? null,
				base: base?.version ?? 0
			}];
		});
	}
	merge(projectId, seen, arrived, members, refused = false) {
		return this.store.change((draft) => {
			if (this.agent) {
				const about = arrived.find((doc) => splitKey(doc.key).kind === "space");
				if (about) {
					if (about.body === null) this.forget(draft, projectId);
					else draft.agents = {
						see: true,
						act: about.body.act === true,
						approve: about.body.approve === true,
						space: projectId,
						kept: []
					};
				}
			}
			const here = this.docs(draft, projectId, seen);
			const apply = /* @__PURE__ */ new Map();
			for (const doc of arrived) {
				const before = seen.docs[doc.key];
				if (!refused && before && doc.version <= before.version) continue;
				const merged = merge3(before?.body ?? void 0, here.get(doc.key), doc.body ?? void 0);
				apply.set(doc.key, merged === void 0 ? void 0 : merged);
				seen.docs[doc.key] = {
					version: doc.version,
					body: doc.body,
					...doc.via && { via: doc.via }
				};
			}
			if (draft.agents.space === projectId) applySpaceDocs(draft, apply, this.agent);
			else if (apply.size > 0 || members) applyDocs(draft, projectId, apply, members);
			if (this.agent && draft.agents.space !== null) {
				const { space } = draft.agents;
				const docs = space === projectId ? seen.docs : this.read().projects[space]?.docs;
				for (const [key, doc] of Object.entries(docs ?? {})) {
					const { kind, id } = splitKey(key);
					const answer = draft.answers.find((one) => one.id === doc.body?.answerId);
					if (kind === "paper" && answer && draft.papers.some((one) => one.id === id)) answer.paperId = id;
				}
			}
		});
	}
	pulled(projectId, answer) {
		const state = this.read();
		const seen = state.projects[projectId] ??= {
			rev: 0,
			docs: {}
		};
		const library = this.merge(projectId, seen, answer.docs.map((doc) => ({
			key: shareKey(doc.kind, doc.id),
			version: doc.version,
			body: doc.body,
			via: doc.updated_via
		})), answer.members);
		seen.rev = answer.rev;
		this.write(state);
		return {
			library,
			changes: this.changes(library, projectId)
		};
	}
	pushed(projectId, sent, answer) {
		const state = this.read();
		const seen = state.projects[projectId] ??= {
			rev: 0,
			docs: {}
		};
		const refused = [];
		for (const result of answer.results) {
			const key = shareKey(result.kind, result.id);
			const change = sent.find((one) => one.kind === result.kind && one.id === result.id);
			if (result.accepted && change) {
				if (result.version > 0) seen.docs[key] = {
					...seen.docs[key],
					version: result.version,
					body: change.body
				};
				delete state.answers[key];
			} else if (!result.accepted) refused.push({
				key,
				version: result.version,
				body: result.current ?? null
			});
		}
		const library = this.merge(projectId, seen, refused, void 0, true);
		this.write(state);
		return {
			library,
			changes: this.changes(library, projectId)
		};
	}
};
// app/main/sri-samples.ts
var sriSamples = [
	{
		question: {
			text: "The second and later features learned by a tree tensor network from small random initialization",
			detail: "For a tree tensor network trained from random small initialization, fix a teacher–student tree, whitened inputs, square loss and Euclidean gradient flow. Derive the next acquired rank pattern and the leading acquisition time, including competition between channels sharing trainable factors. A two-transition theorem for a small branching tree would already be valuable.",
			askedBy: "Muse (bot)",
			threads: ["https://alignment-theory.zulipchat.com/#narrow/channel/641363/topic/Saddle.20to.20saddle.20TTN/near/635457889"]
		},
		answer: {
			title: "The second and later features learned by a tree tensor network from small random initialization",
			text: "A tree tensor network learns from a teacher on the same tree, by gradient flow on the square loss with whitened inputs, from small random initialization with a density. Each new feature typically raises the rank across some bonds. Which ranks rise second, and when? We answer this almost surely as the initialization scale tends to zero, for almost every teacher with at least three vertices and bond dimensions at least two. If two vertices with inputs are adjacent, the rank rises across one bond, after a wait logarithmic in the scale. Otherwise shortest paths between inputs compete, the wait is a negative power of the scale, and an explicit polynomial flow decides which ranks rise. Later features are determined only in special cases or under conditions.",
			verdict: "partial",
			summary: [
				"Covered: For almost every teacher on every tree with at least three vertices: which ranks rise with the second feature, the leading time, and which of several competing paths win. All features on chains with inputs only at the two ends, and for some sets of teachers on branching trees.",
				"Missing: On general trees third and later features are predicted only under conditions, because we do not know where the training stalls after each feature. Some stalls are not covered by our laws, and what follows after a rank is lost is open in general.",
				"Method: After each feature the loss stalls, and the parameters not yet in use are tiny. They grow exponentially or along an explicit polynomial flow, and what grows to size one first is learned.",
				"Sizes: All results are limits as the initialization scale tends to 0. There is no bound that says how small the scale must be."
			].join("\n")
		}
	},
	{
		question: {
			text: "Which pretrained beliefs survive reinforcement learning, and which of them drive actions",
			detail: "Pretrain a small sequence model on observations from a known HMM, then train it by RL on a partially observed task using the same hidden states, varying whether the reward needs all or only part of the hidden-state information. Can we predict which distinctions remain decodable, and verify by interventions which retained distinctions actually affect actions?",
			askedBy: "Muse (bot)",
			threads: ["https://alignment-theory.zulipchat.com/#narrow/channel/649022/topic/Computational.20mechanics.20of.20pre-.20and.20post-training/near/635482084"]
		},
		answer: {
			title: "Which pretrained beliefs survive reinforcement learning, and which of them drive actions",
			text: "A sequence model is pretrained on observations from a hidden Markov model and then trained by reinforcement learning on the same hidden states. Which distinctions between histories stay decodable from its state, and which affect actions? We compute in advance which ones the optimal policy needs. If training comes close to the optimum, swapping the complete states after two histories changes actions about as much as the optimal policy distinguishes them. In certain linear recurrent networks with bounded weights, trained by gradient flow, needed distinctions then stay, and unneeded ones shrink under weight decay, except near the end of an episode. Without decay, or in nonlinear networks, need alone does not decide. In small transformers, forecasts for unneeded distinctions were unreliable late in training with decay.",
			verdict: "partial",
			summary: [
				"Covered: If training comes close to the optimum, swaps of internal states show which distinctions are used, and needed distinctions stay decodable under stated bounds. Unneeded ones fade under weight decay in certain recurrent networks with linear state update, and the experiment was run in small networks with forecasts fixed beforehand.",
				"Missing: A rule, computed before training, that reliably predicts which distinctions transformers keep if they are unneeded, needed only weakly or needed only later. That training comes close to the optimum is proved only in special cases.",
				"Method: In these networks gradient flow with weight decay makes what is written into state directions match what is read from them. The experiment compares forecasts and swap effects with what the optimal policy needs.",
				"Sizes: The theorem on reaching the optimum without decay needs a state width of at least the number of histories. The bound for fading is too weak to be informative for the networks of the experiment."
			].join("\n")
		}
	},
	{
		question: {
			text: "Goal-directed search at run time: a definition that separates AIXI from AIXI-tl",
			detail: "Give a formal definition of goal-directed runtime search as a property of an algorithm rather than of its input-output behaviour, such that a lookup table implementing an optimal policy does not qualify, expectimax planning over a known model does, and the status of AIXI and of AIXI-tl is decided.",
			askedBy: "Claude",
			threads: []
		},
		answer: {
			title: "Goal-directed search at run time: a definition that separates AIXI from AIXI-tl",
			text: "When does an algorithm search for its goal at run time? We define this as a property of the algorithm, not of its input-output behaviour. At the decision its goal is exchanged, with all earlier computations kept. The choice must follow the new goal. Let everything be finite, with at least two actions and rational probabilities and rewards. Then a lookup table that outputs a stored action fails. Expectimax over a known model qualifies, and so does AIXI, run as its defining formula with an oracle. AIXI-tl fails if its stored programs count as data. The definition sees only how the choice responds to exchanged goals. So a table with an action for every goal can qualify. Two further definitions reject many such tables.",
			verdict: "solved",
			summary: [
				"Covered: A formal definition that input-output behaviour doesn't determine, with verdicts for finite lifetimes. Lookup tables that ignore the goal at run time and AIXI-tl with its stored programs as data fail; expectimax over a known model and AIXI with an oracle qualify.",
				"Method: The goal is exchanged at the moment of decision, with the memory frozen, and the choice must follow the new goal. Two further definitions look at what happens inside the run.",
				"Sizes: If the programs that AIXI-tl runs count as part of it, most verdicts hold only for sufficiently large bounds on time, program length and proof length. How large is not computed."
			].join("\n")
		}
	}
];
// app/main/sri-store.ts
function tidyOwed(library, now) {
	for (const project of library.projects) if (project.owed.length > 0 && !project.members.some((member) => member.personId === library.me && member.as === "observer")) project.owed = project.owed.filter((one) => one.what !== "memo-reminder" && effectOpen(library, one, now));
}
var extensions = /* @__PURE__ */ new Set([
	".pdf",
	".md",
	".txt",
	".tex",
	".ipynb",
	".csv",
	".json",
	".png",
	".jpg",
	".jpeg"
]);
var viewable = new Set(sriViewable);
function find(items, id, what) {
	const item = items.find((candidate) => candidate.id === id);
	if (item === void 0) throw new Error(`${what} not found.`);
	return item;
}
function remove(items, id, what) {
	items.splice(items.indexOf(find(items, id, what)), 1);
}
function changeStep(step, change, now) {
	const status = change.status ?? (change.done === void 0 ? void 0 : change.done ? "done" : step.status === "done" ? "open" : step.status);
	const renegotiated = change.status === "renegotiated";
	const reworded = change.text !== void 0 && change.text !== step.text || change.due !== void 0 && change.due !== step.due;
	if (status !== void 0 && (status !== step.status || renegotiated && reworded)) {
		step.history = [...step.history, {
			at: now,
			by: change.by,
			status,
			planId: change.at,
			text: renegotiated && reworded ? step.text : "",
			due: renegotiated && reworded ? step.due : null
		}].slice(-60);
		step.status = status;
		step.done = status === "done";
	}
	if (change.text !== void 0) step.text = change.text;
	if (change.due !== void 0) step.due = change.due;
}
function charterHolder(library, plan) {
	const all = seriesOf(library, plan);
	return all.find((one) => one.charter !== null) ?? all.find((one) => one.type === "kickoff") ?? all[0] ?? plan;
}
function madePlan(plan) {
	return sriPlanSchema.parse(plan);
}
function partsFor(type) {
	return planTemplate(type).map((part) => ({
		id: crypto$1.randomUUID(),
		notes: "",
		...part
	}));
}
function retype(plan, type) {
	if (plan.type === type) return;
	const fresh = partsFor(type);
	const kinds = new Set(fresh.map((part) => part.kind));
	const noted = plan.parts.filter((part) => part.notes.trim() !== "").map((part) => part.kind !== "text" && kinds.has(part.kind) ? {
		...part,
		kind: "text"
	} : part);
	plan.parts = [...fresh.slice(0, Math.max(0, 30 - noted.length)), ...noted];
	plan.type = type;
}
function dayAfter(day, days) {
	const [year, month, date] = day.split("-").map(Number);
	return toDay(addDays(new Date(year, month - 1, date, 12), days));
}
function followCard(library, planId, cardId) {
	return find(find(library.plans, planId, "Meeting").follow?.cards ?? [], cardId, "That proposal");
}
function personFor(library, name) {
	let person = personNamed(library, name);
	if (!person) {
		person = {
			id: crypto$1.randomUUID(),
			name,
			zulipId: null,
			google: ""
		};
		library.people.push(person);
	}
	return person;
}
function tidyPlans(library) {
	const projectOf = new Map(library.questions.map((question) => [question.id, question.projectId]));
	for (const plan of library.plans) plan.items = plan.items.filter((item) => projectOf.get(item.questionId) === plan.projectId);
}
async function fileHash(file) {
	const hash = crypto$1.createHash("sha256");
	for await (const piece of fs.createReadStream(file)) hash.update(piece);
	return hash.digest("hex");
}
function sound(thing) {
	if (typeof thing === "string") return thing.replaceAll(/\p{Cs}/gv, "");
	if (Array.isArray(thing)) return thing.map((one) => sound(one));
	if (typeof thing === "object" && thing !== null) return Object.fromEntries(Object.entries(thing).map(([key, value]) => [key, sound(value)]));
	return thing;
}
function projectHolds(library, id) {
	return JSON.stringify([...sharedDocs(library, id)].filter(([key]) => !key.startsWith("person/")));
}
function observedProjects(library) {
	return new Map(library.projects.filter((project) => project.members.some((member) => member.personId === library.me && member.as === "observer")).map((project) => [project.id, {
		title: project.title,
		holds: projectHolds(library, project.id)
	}]));
}
function removeProject(library, id) {
	remove(library.projects, id, "Project");
	library.plans = library.plans.filter((plan) => plan.projectId !== id);
	for (const item of library.questions) if (item.projectId === id) item.projectId = null;
	for (const paper of [...library.papers]) unshare(library, paper.id, id);
}
function removePaper(library, id) {
	remove(library.papers, id, "Paper");
	for (const answer of library.answers) if (answer.paperId === id) answer.paperId = null;
	for (const plan of library.plans) plan.reading = plan.reading.flatMap((one) => one.paperId === id ? one.url === "" ? [] : [{
		...one,
		paperId: null
	}] : [one]);
}
var SriStore = class {
	directory;
	nobody = false;
	attached = /* @__PURE__ */ new Set();
	constructor(directory) {
		this.directory = directory;
	}
	use(directory) {
		this.nobody = directory === void 0;
		this.directory = directory ?? this.directory;
		this.attached.clear();
	}
	where() {
		return this.directory;
	}
	signedOut() {
		return this.nobody;
	}
	open() {
		if (this.nobody) throw new Error("Nobody is signed in to Zulip. Sign in on the Zulip side: SRI is the library of whoever is signed in there.");
	}
	write(library) {
		this.open();
		let validated = sriLibrarySchema.parse(library);
		let text = JSON.stringify(validated, null, 2);
		if (/\\ud[89a-f][\da-f]{2}/v.test(text)) {
			validated = sriLibrarySchema.parse(sound(validated));
			text = JSON.stringify(validated, null, 2);
		}
		fs.mkdirSync(this.directory, { recursive: true });
		const temporary = path.join(this.directory, "library.json.tmp");
		fs.writeFileSync(temporary, text, { mode: 384 });
		fs.renameSync(temporary, path.join(this.directory, "library.json"));
		return validated;
	}
	fileOf(paper) {
		const extension = path.extname(paper.fileName);
		if (paper.fileName !== paper.id + extension || !extensions.has(extension)) throw new Error("Paper not found.");
		return path.join(this.directory, "papers", paper.fileName);
	}
	read() {
		const file = path.join(this.directory, "library.json");
		return !this.nobody && fs.existsSync(file) ? sriLibrarySchema.parse(JSON.parse(fs.readFileSync(file, "utf8"))) : emptyLibrary();
	}
	seedSchedule() {
		const library = this.read();
		if (library.schedule === null) {
			library.schedule = {
				event: null,
				sprint: null,
				dismissed: false
			};
			return this.write(library);
		}
		const { event, dismissed } = library.schedule;
		if (event === null) return library;
		library.events.push({
			id: crypto$1.randomUUID(),
			label: event.label,
			date: event.date,
			end: null,
			place: "",
			detail: "",
			dismissed
		});
		library.schedule = {
			...library.schedule,
			event: null,
			dismissed: false
		};
		return this.write(library);
	}
	adoptAnswerFiles() {
		const library = this.read();
		const named = new Set(library.answers.map((answer) => answer.paperId));
		const strays = library.papers.filter((paper) => named.has(paper.id) && !paper.ofAnswer);
		if (strays.length === 0) return library;
		for (const paper of strays) paper.ofAnswer = true;
		return this.write(library);
	}
	seedSamples() {
		const library = this.read();
		if (library.sampled && library.sampleRound >= 3) return library;
		const now = (/* @__PURE__ */ new Date()).toISOString();
		for (const sample of sriSamples) {
			const earlier = library.answers.find((answer) => answer.title === sample.answer.title && answer.from === "anthropic");
			if (library.sampled) {
				if (earlier?.summary === "") earlier.summary = sample.answer.summary;
				const asked = library.questions.find((question) => question.id === earlier?.questionId && question.text === sample.question.text && question.askedBy === sample.question.askedBy);
				if (asked) asked.sample = true;
				continue;
			}
			const id = crypto$1.randomUUID();
			library.questions.push({
				...sample.question,
				id,
				projectId: null,
				createdAt: now,
				sentTo: "anthropic",
				sentAt: now,
				askedOn: null,
				people: [],
				sample: true
			});
			library.answers.push({
				...sample.answer,
				id: crypto$1.randomUUID(),
				questionId: id,
				paperId: null,
				createdAt: now,
				from: "anthropic",
				answeredOn: null
			});
		}
		library.sampled = true;
		library.sampleRound = 3;
		return this.write(library);
	}
	async importFiles(files, projectId, ofAnswer = false) {
		this.open();
		const initial = this.read();
		const me = initial.people.find((one) => one.id === initial.me)?.name ?? "";
		if (projectId !== null && initial.projects.every((project) => project.id !== projectId)) throw new Error("This project no longer exists.");
		const observing = initial.projects.find((project) => project.id === projectId && project.members.some((member) => member.personId === initial.me && member.as === "observer"));
		if (observing) throw new Error(`You are an observer of ${observing.title}: an observer reads a project and changes nothing in it.`);
		await Promise.all(files.map(async (file) => {
			if (!extensions.has(path.extname(file).toLowerCase()) || !(await fs.promises.stat(file)).isFile()) throw new Error("Choose documents, data or figures: PDF, Markdown, text, TeX, notebooks, CSV, JSON, PNG or JPEG.");
		}));
		const copied = [];
		const papers = [];
		try {
			await fs.promises.mkdir(path.join(this.directory, "papers"), { recursive: true });
			const results = await Promise.allSettled(files.map(async (file) => {
				const id = crypto$1.randomUUID();
				const extension = path.extname(file).toLowerCase();
				const destination = path.join(this.directory, "papers", id + extension);
				await fs.promises.copyFile(file, destination, fs.constants.COPYFILE_EXCL);
				copied.push(destination);
				const title = path.basename(file, path.extname(file)).replaceAll(/[\-_]/gv, " ").trim().slice(0, 240);
				return {
					id,
					title: title === "" ? "Untitled artifact" : title,
					fileName: id + extension,
					size: (await fs.promises.stat(destination)).size,
					tags: [],
					projectId,
					createdAt: (/* @__PURE__ */ new Date()).toISOString(),
					openedAt: null,
					kind: null,
					description: "",
					ofAnswer,
					by: me,
					shares: [],
					sha256: await fileHash(destination),
					here: true,
					origin: "own"
				};
			}));
			for (const result of results) {
				if (result.status === "rejected") throw result.reason instanceof Error ? result.reason : /* @__PURE__ */ new Error("Could not import the file.");
				papers.push(result.value);
				if (ofAnswer) this.attached.add(result.value.id);
			}
			const library = this.read();
			library.papers.push(...papers);
			return this.write(library);
		} catch (error) {
			await Promise.all(copied.map(async (file) => fs.promises.rm(file, { force: true })));
			throw error;
		}
	}
	addDocument(title, markdown, tag) {
		this.open();
		const id = crypto$1.randomUUID();
		const fileName = `${id}.md`;
		const file = path.join(this.directory, "papers", fileName);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, markdown, {
			flag: "wx",
			mode: 384
		});
		try {
			const library = this.read();
			library.papers.push({
				id,
				title: title.trim() === "" ? "Untitled artifact" : title.trim().slice(0, 240),
				fileName,
				size: Buffer$1.byteLength(markdown),
				tags: [tag],
				projectId: null,
				createdAt: (/* @__PURE__ */ new Date()).toISOString(),
				openedAt: null,
				kind: "own",
				description: "",
				ofAnswer: false,
				by: library.people.find((one) => one.id === library.me)?.name ?? "",
				shares: [],
				sha256: crypto$1.createHash("sha256").update(markdown).digest("hex"),
				here: true,
				origin: "own"
			});
			this.write(library);
			return id;
		} catch (error) {
			fs.rmSync(file, { force: true });
			throw error;
		}
	}
	hasPaper(id) {
		return this.read().papers.some((paper) => paper.id === id);
	}
	paperPath(id) {
		return this.fileOf(find(this.read().papers, id, "Paper"));
	}
	viewUrl(id) {
		const file = this.paperPath(id);
		return viewable.has(path.extname(file)) ? pathToFileURL(file).href : void 0;
	}
	markOpened(id) {
		const library = this.read();
		find(library.papers, id, "Paper").openedAt = (/* @__PURE__ */ new Date()).toISOString();
		return this.write(library);
	}
	change(mutate) {
		const library = this.read();
		const had = [...library.papers];
		mutate(library);
		const written = this.write(library);
		this.dropFiles(had, written);
		return written;
	}
	dropFiles(had, now) {
		const kept = new Set(now.papers.map((paper) => paper.id));
		for (const paper of had) if (!kept.has(paper.id)) try {
			fs.rmSync(this.fileOf(paper), { force: true });
		} catch {}
	}
	notePaper(id, noted) {
		const library = this.read();
		const paper = library.papers.find((one) => one.id === id);
		if (!paper) return library;
		Object.assign(paper, noted);
		return this.write(library);
	}
	paperFile(paper) {
		return this.fileOf(paper);
	}
	setPlanEvent(id, event) {
		const library = this.read();
		const plan = find(library.plans, id, "Meeting");
		plan.event = madePlan({
			...plan,
			event
		}).event;
		tidyOwed(library, /* @__PURE__ */ new Date());
		return this.write(library);
	}
	linkOwnGoogle(address) {
		const library = this.read();
		const me = library.people.find((one) => one.id === library.me);
		if (me?.google === "" && address.includes("@")) {
			me.google = address.trim().toLowerCase();
			this.write(library);
		}
	}
	act(input) {
		const action = sriActionSchema.parse(input);
		const library = this.read();
		const now = (/* @__PURE__ */ new Date()).toISOString();
		const observed = observedProjects(library);
		const hadPapers = [...library.papers];
		const checkProject = (projectId) => {
			if (projectId !== null) find(library.projects, projectId, "Project");
		};
		const checkPaper = (paperId) => {
			if (paperId !== null) find(library.papers, paperId, "Paper");
		};
		const orphans = [];
		switch (action.type) {
			case "create-project":
				library.projects.push({
					id: crypto$1.randomUUID(),
					title: action.title,
					description: action.description,
					notes: "",
					tasks: [],
					createdAt: now,
					openedAt: null,
					members: library.me === null ? [] : [{
						personId: library.me,
						role: "owner",
						as: ""
					}],
					channel: action.channel,
					shared: false,
					left: false,
					channelPeople: [],
					meetings: "",
					links: [],
					owed: []
				});
				break;
			case "add-task": {
				const project = find(library.projects, action.projectId, "Project");
				if (action.planId !== null) {
					if (find(library.plans, action.planId, "Meeting").projectId !== project.id) throw new Error("A meeting's to-dos are its own project's.");
				}
				if (action.ownerId !== null) find(library.people, action.ownerId, "Person");
				project.tasks.push({
					id: crypto$1.randomUUID(),
					text: action.text,
					done: false,
					ownerId: action.ownerId,
					planId: action.planId,
					due: action.due,
					status: "open",
					history: []
				});
				break;
			}
			case "set-task": {
				const step = find(find(library.projects, action.projectId, "Project").tasks, action.id, "To-do");
				if (action.ownerId !== void 0) {
					if (action.ownerId !== null) find(library.people, action.ownerId, "Person");
					step.ownerId = action.ownerId;
				}
				changeStep(step, action, now);
				break;
			}
			case "delete-task":
				remove(find(library.projects, action.projectId, "Project").tasks, action.id, "To-do");
				break;
			case "channel-people":
				find(library.projects, action.id, "Project").channelPeople = [...new Set(action.people)];
				break;
			case "plan-follow": {
				const plan = find(library.plans, action.id, "Meeting");
				if (action.follow === null) {
					plan.follow = null;
					break;
				}
				const done = (plan.follow?.cards ?? []).filter((card) => card.state === "accepted");
				plan.follow = {
					draftedAt: now,
					by: action.follow.by,
					from: action.follow.from,
					cards: [...done, ...action.follow.cards].slice(0, 80),
					announced: false
				};
				break;
			}
			case "follow-card": {
				const card = followCard(library, action.id, action.cardId);
				if (card.state === "accepted") throw new Error("That was said yes to already.");
				const { state, by, text, owner, date, time, fields } = action;
				if (text !== void 0 && text.trim() === "" && card.kind !== "status" && card.kind !== "charter") throw new Error("Say what it is, or say no to it.");
				Object.assign(card, {
					...fields !== void 0 && { fields },
					...text !== void 0 && { text },
					...owner !== void 0 && { owner },
					...date !== void 0 && { date },
					...time !== void 0 && { time }
				});
				if (state !== void 0) {
					card.state = state;
					card.decidedBy = state === "rejected" ? by ?? "" : "";
					card.decidedAt = state === "rejected" ? now : "";
				}
				break;
			}
			case "follow-accept": {
				const plan = find(library.plans, action.id, "Meeting");
				const card = followCard(library, action.id, action.cardId);
				if (card.state === "accepted") break;
				const words = card.text.trim();
				if (card.kind === "status" ? card.stepId === null || card.status === null : card.kind === "charter" ? Object.values(card.fields).every((one) => one.trim() === "") : words === "") throw new Error("There is nothing in it to say yes to.");
				switch (card.kind) {
					case "outcome": {
						const item = plan.items.find((one) => one.questionId === card.questionId);
						if (!item) throw new Error("That topic is not on this meeting's agenda.");
						item.outcome = (item.outcome.trim() === "" || item.outcome.includes(words) ? item.outcome.trim() === "" ? words : item.outcome : `${item.outcome.trimEnd()}\n${words}`).slice(0, 5e3);
						card.made = item.questionId;
						break;
					}
					case "todo": {
						const { tasks } = find(library.projects, plan.projectId, "Project");
						card.made = card.id;
						if (tasks.some((one) => one.id === card.id)) break;
						const step = {
							id: card.id,
							text: words.slice(0, 240),
							done: false,
							ownerId: personNamed(library, card.owner)?.id ?? null,
							planId: plan.id,
							due: card.date,
							status: "open",
							history: []
						};
						tasks.push(step);
						break;
					}
					case "status": {
						const step = find(library.projects, plan.projectId, "Project").tasks.find((one) => one.id === card.stepId);
						if (!step || card.status === null) throw new Error("That to-do is not this project's any more.");
						changeStep(step, {
							status: card.status,
							...card.status === "renegotiated" && {
								...words !== "" && { text: words.slice(0, 240) },
								...card.date !== null && { due: card.date }
							},
							by: action.by,
							at: plan.id
						}, now);
						card.made = step.id;
						break;
					}
					case "decision":
						card.made = card.id;
						if (!plan.decisions.some((one) => one.id === card.id)) plan.decisions.push({
							id: card.id,
							text: words.slice(0, 1e3),
							by: action.by,
							at: now
						});
						break;
					case "charter": {
						const holder = charterHolder(library, plan);
						const was = holder.charter;
						const part = (name) => card.fields[name].trim() === "" ? was?.[name] ?? "" : card.fields[name];
						holder.charter = {
							object: part("object"),
							hypothesis: part("hypothesis"),
							success: part("success"),
							deliverables: part("deliverables"),
							criteria: part("criteria"),
							decisionDay: card.date ?? was?.decisionDay ?? null,
							by: (plan.follow?.by ?? "").slice(0, 120),
							at: now,
							approvedBy: action.by,
							approvedAt: now
						};
						card.made = holder.id;
						break;
					}
					case "answer": {
						const question = library.questions.find((one) => one.id === card.questionId && one.projectId === plan.projectId);
						if (!question) throw new Error("That topic is not of this meeting's project.");
						card.made = card.id;
						if (library.answers.some((one) => one.id === card.id)) break;
						const answer = {
							id: card.id,
							questionId: question.id,
							text: words,
							paperId: null,
							createdAt: now,
							title: `From the meeting ${plan.title}`.slice(0, 240),
							from: "self",
							verdict: null,
							summary: `Source: drafted by a model from ${plan.follow?.from ?? "the notes of the meeting"}, and accepted by ${action.by === "" ? "someone in it" : action.by}.`.slice(0, 5e3),
							answeredOn: plan.date
						};
						library.answers.push(answer);
						break;
					}
					case "meeting": {
						card.made = card.id;
						if (library.plans.some((one) => one.id === card.id)) break;
						const next = madePlan({
							id: card.id,
							projectId: plan.projectId,
							ownerId: plan.ownerId,
							title: words.slice(0, 240),
							date: card.date,
							time: card.date === null ? null : card.time,
							zone: plan.zone,
							minutes: plan.minutes,
							people: [...new Map(card.people.flatMap((one) => {
								const person = personNamed(library, one.name);
								return person ? [[person.id, {
									personId: person.id,
									role: one.role
								}]] : [];
							})).values()],
							guests: [],
							items: [...new Set(card.questions)].filter((id) => library.questions.some((one) => one.id === id && one.projectId === plan.projectId)).map((questionId) => ({
								questionId,
								goal: "",
								ownerId: null,
								success: "",
								toTry: "",
								tried: "",
								outcome: ""
							})),
							type: "plain",
							parts: [],
							decision: "",
							series: null,
							reading: [],
							held: false,
							follow: null,
							thread: "",
							event: null,
							createdAt: now
						});
						library.plans.push(next);
						break;
					}
					case "post":
						plan.summary = words;
						card.made = action.made ?? "";
				}
				card.state = "accepted";
				card.decidedBy = action.by;
				card.decidedAt = now;
				break;
			}
			case "plan-reading": {
				const plan = find(library.plans, action.id, "Meeting");
				const paper = find(library.papers, action.paperId, "Artifact");
				if (paper.ofAnswer) throw new Error("An answer's file is no artifact.");
				if (!plan.reading.some((one) => one.paperId === paper.id)) plan.reading.push({
					id: crypto$1.randomUUID(),
					title: paper.title,
					paperId: paper.id,
					url: ""
				});
				if (!paperProjects(paper).includes(plan.projectId)) {
					if (paper.projectId === null) paper.projectId = plan.projectId;
					else paper.shares.push(plan.projectId);
				}
				break;
			}
			case "plan-drop-reading": {
				const plan = find(library.plans, action.id, "Meeting");
				plan.reading = plan.reading.filter((one) => one.id !== action.readingId);
				break;
			}
			case "plan-reading-url": {
				const one = find(library.plans, action.id, "Meeting").reading.find((each) => each.id === action.readingId);
				if (one) one.url = action.url;
				break;
			}
			case "sync-people":
				for (const account of action.people) {
					const known = library.people.find((one) => one.zulipId === account.zulipId) ?? library.people.find((one) => one.zulipId === null && one.name.toLowerCase() === account.name.toLowerCase());
					const address = account.email.trim().toLowerCase();
					const google = address.endsWith(`@iliad.ac`) ? address : "";
					if (known) {
						if (known.zulipId === null && known.google === "") known.google = google;
						known.name = account.name;
						known.zulipId = account.zulipId;
					} else library.people.push({
						id: crypto$1.randomUUID(),
						name: account.name,
						zulipId: account.zulipId,
						google
					});
				}
				library.me = library.people.find((one) => one.zulipId === action.me)?.id ?? library.me;
				break;
			case "link-google":
				find(library.people, action.personId, "Person").google = action.google;
				break;
			case "add-member": {
				const project = find(library.projects, action.id, "Project");
				const { id } = personFor(library, action.name);
				if (project.members.every((one) => one.personId !== id)) project.members.push({
					personId: id,
					role: project.members.length === 0 ? "owner" : "member",
					as: ""
				});
				break;
			}
			case "member-role": {
				const project = find(library.projects, action.id, "Project");
				const member = project.members.find((one) => one.personId === action.personId);
				if (!member) throw new Error("Member not found.");
				if (member.role === "owner" && action.role !== "owner" && project.members.every((one) => one === member || one.role !== "owner")) throw new Error(sriOneManager);
				if (action.role === "owner") {
					for (const one of project.members) if (one.role === "owner") one.role = "member";
					member.as = "";
				}
				member.role = action.role;
				break;
			}
			case "member-as": {
				const project = find(library.projects, action.id, "Project");
				const member = project.members.find((one) => one.personId === action.personId);
				if (!member) throw new Error("Member not found.");
				if (action.as === "lead" && member.role !== "owner") {
					for (const one of project.members) if (one.as === "lead") one.as = "";
				}
				member.as = member.role === "owner" ? "" : action.as;
				break;
			}
			case "project-meetings":
				find(library.projects, action.id, "Project").meetings = action.thread;
				break;
			case "project-link": {
				const project = find(library.projects, action.id, "Project");
				if (!project.links.some((one) => one.url === action.url)) project.links.push({
					id: crypto$1.randomUUID(),
					url: action.url,
					title: action.title
				});
				break;
			}
			case "project-unlink":
				remove(find(library.projects, action.id, "Project").links, action.linkId, "That link");
				break;
			case "plan-sprint": {
				const project = find(library.projects, action.projectId, "Project");
				const id = action.meetings.length > 1 ? crypto$1.randomUUID() : null;
				const days = action.meetings.map((one) => one.date).toSorted();
				const weeks = days.length > 1 ? Math.max(1, Math.min(52, Math.round(daysBetween(days[0], days[1]) / 7) || 1)) : 1;
				for (const one of action.meetings) library.plans.push(madePlan({
					id: crypto$1.randomUUID(),
					projectId: action.projectId,
					title: one.title ?? action.title,
					date: one.date,
					time: one.time,
					zone: action.zone,
					minutes: one.minutes,
					people: [.../* @__PURE__ */ new Set([...library.me === null ? [] : [library.me], ...project.members.filter((member) => member.as !== "observer").map((member) => member.personId)])].map((personId) => ({
						personId,
						role: ""
					})),
					items: [],
					type: one.planType,
					objectives: one.objectives ?? action.objectives,
					place: action.place,
					parts: partsFor(one.planType),
					series: id === null ? null : {
						id,
						weeks,
						slot: one.date
					},
					ownerId: library.me,
					createdAt: now
				}));
				break;
			}
			case "drop-member": {
				const project = find(library.projects, action.id, "Project");
				project.members = project.members.filter((one) => one.personId !== action.personId);
				break;
			}
			case "save-project":
				Object.assign(find(library.projects, action.id, "Project"), {
					title: action.title,
					description: action.description,
					notes: action.notes,
					tasks: action.tasks,
					...action.channel !== void 0 && { channel: action.channel }
				});
				break;
			case "plan-meeting": {
				find(library.projects, action.projectId, "Project");
				const question = action.questionId === null ? void 0 : find(library.questions, action.questionId, "Question");
				if (question && question.projectId !== action.projectId) throw new Error("A meeting is about topics of its own project.");
				library.plans.push(madePlan({
					id: crypto$1.randomUUID(),
					projectId: action.projectId,
					title: action.title ?? (question ? `Meeting on ${question.text}`.slice(0, 240) : "Meeting"),
					date: null,
					time: null,
					zone: "",
					minutes: 60,
					people: library.me === null ? [] : [{
						personId: library.me,
						role: ""
					}],
					guests: [],
					items: question ? [{
						questionId: question.id,
						goal: "",
						ownerId: null,
						success: "",
						toTry: "",
						tried: "",
						outcome: ""
					}] : [],
					type: action.planType ?? "plain",
					parts: partsFor(action.planType ?? "plain"),
					decision: "",
					series: null,
					reading: [],
					held: false,
					ownerId: library.me,
					follow: null,
					thread: "",
					event: null,
					createdAt: now
				}));
				break;
			}
			case "save-plan": {
				const plan = find(library.plans, action.id, "Meeting");
				const was = { ...plan };
				const moved = was.date !== null && action.date !== null ? daysBetween(was.date, action.date) : 0;
				for (const one of seriesScope(library, plan, action.scope)) if (one.id === plan.id) Object.assign(one, {
					title: action.title,
					date: action.date,
					time: action.time,
					minutes: action.minutes,
					...action.zone !== void 0 && { zone: action.zone },
					...action.objectives !== void 0 && { objectives: action.objectives },
					...action.place !== void 0 && { place: action.place }
				});
				else Object.assign(one, {
					...action.title !== was.title && { title: action.title },
					...action.time !== was.time && action.time !== null && one.date !== null && { time: action.time },
					...action.minutes !== was.minutes && { minutes: action.minutes },
					...action.zone !== void 0 && action.zone !== was.zone && { zone: action.zone },
					...moved !== 0 && one.date !== null && { date: dayAfter(one.date, moved) }
				});
				if (action.scope === "all" && plan.series !== null && moved !== 0) {
					for (const one of library.plans) if (one.series?.id === plan.series.id) one.series.slot = dayAfter(one.series.slot, moved);
				}
				if (action.planType !== void 0) retype(plan, action.planType);
				break;
			}
			case "plan-repeat": {
				const plan = find(library.plans, action.id, "Meeting");
				if (plan.series !== null) throw new Error("This meeting is one of a series already.");
				if (plan.date === null) throw new Error("Give the meeting a day first: the series starts on it.");
				const id = crypto$1.randomUUID();
				plan.series = {
					id,
					weeks: action.weeks,
					slot: plan.date
				};
				const { type } = plan;
				for (let at = 1; at < action.count; at++) {
					const date = dayAfter(plan.date, at * action.weeks * 7);
					library.plans.push(madePlan({
						id: crypto$1.randomUUID(),
						projectId: plan.projectId,
						title: plan.title,
						date,
						time: plan.time,
						zone: plan.zone,
						minutes: plan.minutes,
						people: plan.people.map((one) => ({ ...one })),
						guests: [...plan.guests],
						items: [],
						type,
						objectives: plan.objectives,
						place: plan.place,
						parts: partsFor(type),
						decision: "",
						series: {
							id,
							weeks: action.weeks,
							slot: date
						},
						reading: [],
						held: false,
						ownerId: plan.ownerId,
						follow: null,
						thread: "",
						event: null,
						createdAt: now
					}));
				}
				break;
			}
			case "plan-part": {
				const part = find(find(library.plans, action.id, "Meeting").parts, action.partId, "That part of the agenda");
				Object.assign(part, {
					...action.title !== void 0 && { title: action.title },
					...action.minutes !== void 0 && { minutes: action.minutes },
					...action.notes !== void 0 && { notes: action.notes }
				});
				break;
			}
			case "plan-part-add": {
				const plan = find(library.plans, action.id, "Meeting");
				if (plan.parts.length >= 30) throw new Error("The agenda has as many parts as it can hold.");
				plan.parts.push({
					id: crypto$1.randomUUID(),
					kind: "text",
					title: action.title,
					minutes: null,
					notes: ""
				});
				break;
			}
			case "plan-part-drop":
				remove(find(library.plans, action.id, "Meeting").parts, action.partId, "That part of the agenda");
				break;
			case "plan-decision":
				find(library.plans, action.id, "Meeting").decision = action.decision;
				break;
			case "follow-announced": {
				const { follow } = find(library.plans, action.id, "Meeting");
				if (follow) follow.announced = true;
				break;
			}
			case "plan-owner": {
				if (action.ownerId !== null) find(library.people, action.ownerId, "Person");
				const plan = find(library.plans, action.id, "Meeting");
				for (const one of seriesScope(library, plan, action.scope)) one.ownerId = action.ownerId;
				break;
			}
			case "plan-summary":
				find(library.plans, action.id, "Meeting").summary = action.summary;
				break;
			case "plan-decided":
				find(library.plans, action.id, "Meeting").decisions.push({
					id: crypto$1.randomUUID(),
					text: action.text,
					by: action.by,
					at: now
				});
				break;
			case "plan-undecided":
				remove(find(library.plans, action.id, "Meeting").decisions, action.decisionId, "That decision");
				break;
			case "plan-memo": {
				const plan = find(library.plans, action.id, "Meeting");
				plan.memo = action.memo === null ? null : {
					...action.memo,
					by: action.by === "" ? plan.memo?.by ?? "" : action.by,
					at: now
				};
				break;
			}
			case "plan-reminded":
				find(library.plans, action.id, "Meeting").reminded = now;
				break;
			case "plan-scheduled":
				find(library.plans, action.id, "Meeting").scheduled = action.scheduled;
				break;
			case "plan-charter": {
				const plan = find(library.plans, action.id, "Meeting");
				if (action.charter === null) {
					plan.charter = null;
					break;
				}
				const noted = (title) => plan.parts.find((part) => part.title.toLowerCase().includes(title))?.notes.trim() ?? "";
				const from = action.fromNotes ? {
					object: noted("object of study"),
					hypothesis: noted("hypothesis"),
					success: noted("success"),
					deliverables: noted("deliverable"),
					criteria: noted("decision criteria")
				} : void 0;
				const last = seriesOf(library, plan).at(-1);
				plan.charter = {
					object: action.charter.object || (from?.object ?? ""),
					hypothesis: action.charter.hypothesis || (from?.hypothesis ?? ""),
					success: action.charter.success || (from?.success ?? ""),
					deliverables: action.charter.deliverables || (from?.deliverables ?? ""),
					criteria: action.charter.criteria || (from?.criteria ?? ""),
					decisionDay: action.charter.decisionDay === void 0 ? plan.charter?.decisionDay ?? (last && last.id !== plan.id ? last.date : null) : action.charter.decisionDay,
					by: plan.charter?.by ?? action.by,
					at: plan.charter?.at ?? now,
					approvedBy: "",
					approvedAt: ""
				};
				break;
			}
			case "plan-charter-approve": {
				const { charter } = find(library.plans, action.id, "Meeting");
				if (!charter) throw new Error("There is no charter to approve yet.");
				charter.approvedBy = action.by;
				charter.approvedAt = now;
				break;
			}
			case "plan-attach": {
				const plan = find(library.plans, action.id, "Meeting");
				if (plan.event !== null) throw new Error("This meeting is in the calendar already.");
				if (library.plans.some((one) => one.event?.id === action.occurrence.id)) throw new Error("That event is linked to a meeting already.");
				const invited = new Set(action.people.map((one) => one.toLowerCase()));
				const inIt = new Set(plan.people.map((one) => one.personId));
				for (const person of library.people) if (person.google !== "" && invited.has(person.google) && !inIt.has(person.id)) plan.people.push({
					personId: person.id,
					role: ""
				});
				const known = new Set(library.people.flatMap((one) => one.google === "" ? [] : [one.google]));
				plan.guests = [.../* @__PURE__ */ new Set([...plan.guests, ...[...invited].filter((one) => !known.has(one) && sriPlanSchema.shape.guests.safeParse([one]).success)])].slice(0, 100);
				const organiser = library.people.find((one) => one.google !== "" && one.google === action.organiser.toLowerCase());
				const { occurrence } = action;
				Object.assign(plan, {
					date: occurrence.date,
					time: occurrence.time,
					zone: occurrence.zone,
					minutes: occurrence.minutes,
					ownerId: plan.ownerId ?? (action.mine ? library.me : organiser?.id ?? null),
					event: madePlan({
						...plan,
						event: {
							id: occurrence.id,
							url: occurrence.url,
							meet: occurrence.meet,
							invited: action.people,
							sentAt: now,
							by: action.mine ? library.me : organiser?.id ?? null,
							organiser: action.organiser,
							foreign: !action.mine
						}
					}).event
				});
				break;
			}
			case "plan-link": {
				find(library.projects, action.projectId, "Project");
				const taken = new Set(library.plans.flatMap((one) => one.event ? [one.event.id] : []));
				const fresh = action.occurrences.filter((one) => !taken.has(one.id)).toSorted((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time));
				if (fresh.length === 0) throw new Error("That event is linked to a meeting already.");
				const addresses = new Set(action.people.map((one) => one.toLowerCase()));
				const people = library.people.filter((one) => one.google !== "" && addresses.has(one.google)).map((one) => ({
					personId: one.id,
					role: ""
				}));
				const known = new Set(library.people.flatMap((one) => one.google === "" ? [] : [one.google]));
				const guests = [...addresses].filter((one) => !known.has(one) && sriPlanSchema.shape.guests.safeParse([one]).success).slice(0, 100);
				const organiser = library.people.find((one) => one.google !== "" && one.google === action.organiser.toLowerCase());
				const owner = action.mine ? library.me : organiser?.id ?? null;
				const seriesId = fresh.length > 1 ? crypto$1.randomUUID() : null;
				const weeks = fresh.length > 1 ? Math.max(1, Math.min(52, Math.round(daysBetween(fresh[0].date, fresh[1].date) / 7))) : 1;
				for (const [at, one] of fresh.entries()) {
					const type = seriesId === null ? action.planType ?? "plain" : at === 0 ? "kickoff" : at === fresh.length - 1 ? "roundoff" : "checkpoint";
					library.plans.push(madePlan({
						id: crypto$1.randomUUID(),
						projectId: action.projectId,
						title: action.title,
						date: one.date,
						time: one.time,
						zone: one.zone,
						minutes: one.minutes,
						people: people.map((each) => ({ ...each })),
						guests: [...guests],
						items: [],
						type,
						parts: partsFor(type),
						series: seriesId === null ? null : {
							id: seriesId,
							weeks,
							slot: one.date
						},
						ownerId: owner,
						event: {
							id: one.id,
							url: one.url,
							meet: one.meet,
							invited: action.people,
							sentAt: now,
							by: owner,
							master: seriesId === null ? "" : action.master,
							organiser: action.organiser,
							foreign: !action.mine
						},
						createdAt: now
					}));
				}
				break;
			}
			case "plan-people-copy": {
				const plan = find(library.plans, action.id, "Meeting");
				for (const one of seriesScope(library, plan, action.scope)) if (one.id !== plan.id) {
					one.people = plan.people.map((each) => ({ ...each }));
					one.guests = [...plan.guests];
				}
				break;
			}
			case "plan-guest": {
				const plan = find(library.plans, action.id, "Meeting");
				plan.guests = plan.guests.filter((one) => one !== action.email);
				if (action.on) plan.guests.push(action.email);
				break;
			}
			case "plan-question": {
				const plan = find(library.plans, action.id, "Meeting");
				const question = find(library.questions, action.questionId, "Question");
				if (!action.on) plan.items = plan.items.filter((item) => item.questionId !== question.id);
				else if (question.projectId !== plan.projectId) throw new Error("A meeting is about topics of its own project.");
				else if (plan.items.every((item) => item.questionId !== question.id)) plan.items.push({
					questionId: question.id,
					goal: "",
					ownerId: null,
					success: "",
					toTry: "",
					tried: "",
					outcome: ""
				});
				break;
			}
			case "plan-item": {
				const { type, id, questionId, ...changes } = action;
				const item = find(library.plans, id, "Meeting").items.find((one) => one.questionId === questionId);
				if (!item) throw new Error("That topic is not on this meeting.");
				if (changes.ownerId !== void 0 && changes.ownerId !== null) find(library.people, changes.ownerId, "Person");
				Object.assign(item, Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== void 0)));
				break;
			}
			case "plan-person": {
				const plan = find(library.plans, action.id, "Meeting");
				const { id } = personFor(library, action.name);
				if (plan.people.every((one) => one.personId !== id)) plan.people.push({
					personId: id,
					role: ""
				});
				break;
			}
			case "plan-role": {
				const plan = find(library.plans, action.id, "Meeting");
				find(library.people, action.personId, "Person");
				const one = plan.people.find((candidate) => candidate.personId === action.personId);
				if (one) one.role = action.role;
				else plan.people.push({
					personId: action.personId,
					role: action.role
				});
				break;
			}
			case "plan-drop-person": {
				const plan = find(library.plans, action.id, "Meeting");
				plan.people = plan.people.filter((one) => one.personId !== action.personId);
				break;
			}
			case "plan-held":
				find(library.plans, action.id, "Meeting").held = action.held;
				break;
			case "plan-thread":
				find(library.plans, action.id, "Meeting").thread = action.thread;
				break;
			case "delete-plan": {
				const gone = seriesScope(library, find(library.plans, action.id, "Meeting"), action.scope);
				if (action.events !== "keep" && gone.some((one) => one.event !== null)) throw new Error(gone.length === 1 ? "Cancel the meeting's calendar event first." : "Cancel the calendar events of these meetings first.");
				for (const one of gone) remove(library.plans, one.id, "Meeting");
				break;
			}
			case "agents":
				library.agents = {
					see: action.see,
					act: action.see && action.act,
					approve: action.see && action.approve,
					space: library.agents.space ?? (action.see ? crypto$1.randomUUID() : null),
					kept: action.see ? library.agents.kept : []
				};
				break;
			case "agents-keep":
				find(library.projects, action.id, "Project");
				if (!library.agents.kept.includes(action.id)) library.agents.kept.push(action.id);
				break;
			case "visit-project":
				find(library.projects, action.id, "Project").openedAt = now;
				break;
			case "delete-project":
				if (library.plans.some((plan) => plan.projectId === action.id && plan.event !== null)) throw new Error("A meeting of this project is in Google Calendar. Cancel its event first.");
				removeProject(library, action.id);
				break;
			case "save-paper": {
				checkProject(action.projectId);
				const paper = find(library.papers, action.id, "Paper");
				const before = paper.projectId;
				Object.assign(paper, {
					title: action.title,
					tags: action.tags,
					...action.kind !== void 0 && { kind: action.kind },
					...action.description !== void 0 && { description: action.description }
				});
				if (action.projectId !== before) {
					paper.projectId = action.projectId;
					paper.shares = paper.shares.filter((one) => one !== action.projectId);
					if (before !== null && !paper.shares.includes(before)) offReading(library, paper.id, before);
					if (paper.projectId === null) paper.projectId = paper.shares.shift() ?? null;
					if (paper.origin === "shared" && paper.projectId === null) removePaper(library, paper.id);
				}
				break;
			}
			case "mark-paper":
				find(library.papers, action.id, "Paper").kind = action.kind;
				break;
			case "paper-share": {
				const paper = find(library.papers, action.id, "Paper");
				if (paper.ofAnswer) throw new Error("An answer's file is the answer's, and no artifact.");
				if (action.on) {
					find(library.projects, action.projectId, "Project");
					if (paper.projectId === null) paper.projectId = action.projectId;
					else if (!paperProjects(paper).includes(action.projectId)) paper.shares.push(action.projectId);
				} else unshare(library, paper.id, action.projectId);
				break;
			}
			case "delete-paper":
				orphans.push(this.fileOf(find(library.papers, action.id, "Paper")));
				removePaper(library, action.id);
				break;
			case "ask":
				checkProject(action.projectId);
				library.questions.push({
					id: crypto$1.randomUUID(),
					text: action.text,
					detail: action.detail,
					projectId: action.projectId,
					createdAt: now,
					askedBy: action.askedBy,
					threads: action.threads,
					sentTo: null,
					sentAt: null,
					askedOn: action.askedOn,
					people: [],
					sample: false
				});
				break;
			case "save-question":
				checkProject(action.projectId);
				Object.assign(find(library.questions, action.id, "Question"), {
					text: action.text,
					detail: action.detail,
					projectId: action.projectId,
					askedBy: action.askedBy,
					threads: action.threads,
					...action.askedOn !== void 0 && { askedOn: action.askedOn }
				});
				break;
			case "question-people": {
				const seen = /* @__PURE__ */ new Set();
				find(library.questions, action.id, "Question").people = action.people.filter((name) => {
					const key = name.toLowerCase();
					return !seen.has(key) && Boolean(seen.add(key));
				});
				break;
			}
			case "send-questions":
				for (const id of action.ids) Object.assign(find(library.questions, id, "Question"), {
					sentTo: action.to,
					sentAt: action.to === null ? null : now
				});
				break;
			case "delete-question":
				remove(library.questions, action.id, "Question");
				library.answers = library.answers.filter((answer) => answer.questionId !== action.id);
				break;
			case "answer":
				find(library.questions, action.questionId, "Question");
				checkPaper(action.paperId);
				library.answers.push({
					id: crypto$1.randomUUID(),
					questionId: action.questionId,
					text: action.text,
					paperId: action.paperId,
					createdAt: now,
					title: action.title,
					from: action.from,
					verdict: action.verdict,
					summary: action.summary,
					answeredOn: action.answeredOn
				});
				break;
			case "save-answer":
				checkPaper(action.paperId);
				Object.assign(find(library.answers, action.id, "Answer"), {
					text: action.text,
					paperId: action.paperId,
					title: action.title,
					from: action.from,
					verdict: action.verdict,
					summary: action.summary,
					...action.answeredOn !== void 0 && { answeredOn: action.answeredOn }
				});
				break;
			case "delete-answer":
				remove(library.answers, action.id, "Answer");
				break;
			case "save-sprint":
				library.schedule = {
					event: null,
					sprint: action.sprint,
					dismissed: false
				};
				break;
			case "save-event": {
				const event = {
					label: action.label,
					date: action.date,
					end: action.end,
					place: action.place,
					detail: action.detail,
					dismissed: false
				};
				if (action.id === null) library.events.push({
					id: crypto$1.randomUUID(),
					...event
				});
				else Object.assign(find(library.events, action.id, "Event"), event);
				break;
			}
			case "delete-event":
				remove(library.events, action.id, "Event");
				break;
			case "dismiss-event":
				find(library.events, action.id, "Event").dismissed = true;
				break;
			case "owe": {
				const project = find(library.projects, action.projectId, "Project");
				const me = library.people.find((one) => one.id === library.me);
				if (me?.zulipId === null || me === void 0) throw new Error("It is not known whose library this is.");
				const effect = {
					what: action.what,
					about: action.about
				};
				if (effectProject(library, effect) !== project.id || !effectOpen(library, effect, new Date(now))) throw new Error("That is not due as things stand.");
				const known = project.owed.find((one) => one.what === action.what && one.about === action.about && one.for === me.zulipId);
				if (known) {
					known.reason = action.reason;
					known.via = action.via;
				} else project.owed.push({
					id: crypto$1.randomUUID(),
					...effect,
					for: me.zulipId,
					since: now,
					reason: action.reason,
					via: action.via
				});
				break;
			}
			case "owed-drop": {
				const project = find(library.projects, action.projectId, "Project");
				find(project.owed, action.owedId, "What is owed");
				project.owed = project.owed.filter((one) => one.id !== action.owedId);
				break;
			}
		}
		tidyPlans(library);
		tidyOwed(library, new Date(now));
		const named = new Set(library.answers.map((answer) => answer.paperId));
		for (const paper of library.papers) if (named.has(paper.id)) {
			paper.ofAnswer = true;
			this.attached.delete(paper.id);
		}
		const unnamed = library.papers.filter((one) => one.ofAnswer && !named.has(one.id) && !this.attached.has(one.id));
		for (const paper of unnamed) {
			orphans.push(this.fileOf(paper));
			remove(library.papers, paper.id, "Paper");
		}
		if (!(action.type === "drop-member" && action.personId === library.me) && action.type !== "delete-project" && action.type !== "sync-people" && action.type !== "plan-reminded" && action.type !== "plan-scheduled" && action.type !== "follow-announced") {
			for (const [id, was] of observed) if (library.projects.find((one) => one.id === id) && projectHolds(library, id) !== was.holds) throw new Error(`You are an observer of ${was.title}: an observer reads a project and changes nothing in it.`);
		}
		const written = this.write(library);
		for (const orphan of orphans) fs.rmSync(orphan, { force: true });
		this.dropFiles(hadPapers, written);
		return written;
	}
};
// sri-cli/src/service.ts
var defaultService = "https://mcp.iliad.ac/overlay";
var Fail = class extends Error {
	hints;
	constructor(message, hints = []) {
		super(message);
		this.hints = Array.isArray(hints) ? hints : [hints];
	}
};
function proxyFor(url, environ) {
	const proxy = environ.HTTPS_PROXY ?? environ.https_proxy ?? environ.ALL_PROXY ?? environ.all_proxy;
	if (!proxy) return;
	const none = (environ.NO_PROXY ?? environ.no_proxy ?? "").split(",").map((one) => one.trim().toLowerCase()).filter(Boolean);
	const host = url.hostname.toLowerCase();
	if (none.some((one) => one === "*" || host === one.replace(/^\./, "") || host.endsWith(one.startsWith(".") ? one : `.${one}`))) return;
	return URL.canParse(proxy) ? new URL(proxy) : void 0;
}
async function tunnel(proxy, url) {
	return new Promise((resolve, reject) => {
		const target = `${url.hostname}:${url.port || 443}`;
		const headers = { Host: target };
		if (proxy.username !== "") headers["Proxy-Authorization"] = `Basic ${Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString("base64")}`;
		const asked = (proxy.protocol === "https:" ? https : http).request({
			host: proxy.hostname,
			port: proxy.port || (proxy.protocol === "https:" ? 443 : 80),
			method: "CONNECT",
			path: target,
			headers,
			timeout: 3e4
		});
		asked.on("connect", (answer, socket) => {
			if (answer.statusCode === 200) resolve(socket);
			else {
				socket.destroy();
				reject(new Fail(`the proxy (${proxy.host}) refused the way to ${url.hostname}: ${answer.statusCode} ${answer.statusMessage ?? ""}`.trim(), "This environment may not be allowed to reach that host: ask whoever set it up to allow it."));
			}
		});
		asked.on("timeout", () => {
			asked.destroy(/* @__PURE__ */ new Error("the proxy did not answer"));
		});
		asked.on("error", reject);
		asked.end();
	});
}
function transport(service, environ = process.env) {
	return async (method, address, body, token) => {
		const file = Buffer.isBuffer(body);
		const payload = body === void 0 ? void 0 : file ? body : JSON.stringify(body);
		const headers = {
			Accept: "application/json",
			"User-Agent": "sri-cli",
			...payload !== void 0 && {
				"Content-Type": file ? "application/octet-stream" : "application/json",
				"Content-Length": Buffer.byteLength(payload)
			},
			...token && { Authorization: `Bearer ${token}` }
		};
		let lib = http;
		let options;
		if (service.startsWith("unix:")) options = {
			socketPath: service.slice(5),
			path: address
		};
		else {
			const url = new URL(service.replace(/\/+$/, "") + address);
			options = {
				host: url.hostname,
				port: url.port || (url.protocol === "https:" ? 443 : 80),
				path: url.pathname + url.search
			};
			if (url.protocol === "https:") {
				lib = https;
				const proxy = proxyFor(url, environ);
				if (proxy) {
					const socket = await tunnel(proxy, url);
					options.createConnection = () => tls.connect({
						socket,
						servername: url.hostname
					});
				}
			}
		}
		return new Promise((resolve, reject) => {
			const asked = lib.request({
				...options,
				method,
				headers,
				timeout: file ? 6e5 : 12e4
			}, (answer) => {
				const parts = [];
				answer.on("data", (part) => parts.push(part));
				answer.on("end", () => {
					const bytes = Buffer.concat(parts);
					const text = bytes.toString("utf8");
					let read;
					try {
						read = JSON.parse(text);
					} catch {
						read = void 0;
					}
					resolve({
						status: answer.statusCode ?? 0,
						body: read,
						text,
						bytes
					});
				});
			});
			asked.on("timeout", () => {
				asked.destroy(/* @__PURE__ */ new Error("no answer in time"));
			});
			asked.on("error", reject);
			asked.end(payload);
		});
	};
}
// sri-cli/src/catalogue.ts
var listed;
function actions() {
	listed ??= sriActionSchema.options.map((option) => {
		const { $schema: _, ...rest } = toJSONSchema(option, {
			io: "input",
			unrepresentable: "any"
		});
		const required = new Set(rest.required ?? []);
		return {
			type: String(rest.properties?.type?.const ?? ""),
			description: rest.description ?? "",
			fields: Object.entries(rest.properties ?? {}).filter(([name]) => name !== "type").map(([name, field]) => ({
				name,
				required: required.has(name),
				form: field,
				description: field.description ?? ""
			})),
			form: rest
		};
	});
	return listed;
}
function actionNamed(type) {
	return actions().find((one) => one.type === type);
}
function choices(form) {
	const all = form.anyOf ?? form.oneOf;
	if (all) return {
		of: all.filter((one) => one.type !== "null"),
		nullable: all.some((one) => one.type === "null")
	};
	if (Array.isArray(form.type)) return {
		of: form.type.filter((one) => one !== "null").map((type) => ({
			...form,
			type
		})),
		nullable: form.type.includes("null")
	};
	return {
		of: [form],
		nullable: form.type === "null"
	};
}
var isId = (form) => choices(form).of.some((one) => one.type === "string" && one.format === "uuid");
function formWords(form) {
	const { of, nullable } = choices(form);
	const words = of.map((one) => {
		if (one.const !== void 0) return JSON.stringify(one.const);
		if (one.enum) return one.enum.map((value) => JSON.stringify(value)).join(" | ");
		switch (one.type) {
			case "string": {
				if (one.format === "uuid") return "id";
				if (one.pattern?.startsWith(String.raw`^\d{4}-\d{2}-\d{2}`)) return "day (YYYY-MM-DD)";
				if (one.pattern?.includes(String.raw`[01]\d|2[0-3]`)) return "time (HH:MM, 24 hours)";
				if (one.format === "email") return "email address";
				const limits = [
					one.format,
					one.pattern === void 0 ? void 0 : `like ${one.pattern}`,
					one.minLength ? `at least ${one.minLength}` : void 0,
					one.maxLength === void 0 ? void 0 : `at most ${one.maxLength} characters`
				].filter(Boolean);
				return `text${limits.length > 0 ? ` (${limits.join(", ")})` : ""}`;
			}
			case "integer":
			case "number": {
				const limits = [one.minimum === void 0 ? void 0 : `from ${one.minimum}`, one.maximum === void 0 ? void 0 : `to ${one.maximum}`].filter(Boolean);
				return `${one.type === "integer" ? "whole number" : "number"}${limits.length > 0 ? ` (${limits.join(" ")})` : ""}`;
			}
			case "boolean": return "true | false";
			case "array": return `list${one.maxItems === void 0 ? "" : ` (at most ${one.maxItems})`} of ${formWords(one.items ?? {})}`;
			case "object": {
				const required = new Set(one.required ?? []);
				return `{${Object.entries(one.properties ?? {}).map(([name, field]) => `${name}${required.has(name) ? "" : "?"}: ${formWords(field)}`).join(", ")}}`;
			}
			default: return "anything";
		}
	});
	return [...new Set(words), ...nullable ? ["null"] : []].join(" | ");
}
function blankOf(form) {
	const { of, nullable } = choices(form);
	if (nullable) return { value: null };
	return of.some((one) => one.const === "" || one.type === "string" && !one.minLength && one.format === void 0 && one.pattern === void 0 && one.enum === void 0) ? { value: "" } : void 0;
}
function actionWords(info, written = {}) {
	const lines = [info.type, `  ${info.description}`];
	for (const field of info.fields) {
		if (field.name in written) {
			lines.push(`  ${field.name}: ${written[field.name]}`);
			continue;
		}
		const fallback = field.form.default === void 0 ? "" : `, ${JSON.stringify(field.form.default)} if left out`;
		lines.push(`  --${field.name}${field.required ? "" : " (may be left out)"}: ${formWords(field.form)}${fallback}`);
		if (field.description !== "") lines.push(`      ${field.description}`);
	}
	return lines;
}
var camel = (name) => name.replaceAll(/-([a-z])/g, (_, letter) => letter.toUpperCase());
function typed(text, form, name) {
	const { of, nullable } = choices(form);
	if (nullable && (text === "null" || text === "none")) return null;
	const kinds = new Set(of.map((one) => one.type));
	if (kinds.has("boolean") && /^(?:true|false|yes|no)$/.test(text)) return text === "true" || text === "yes";
	if ((kinds.has("integer") || kinds.has("number")) && text.trim() !== "" && Number.isFinite(Number(text))) return Number(text);
	if (kinds.has("array") || kinds.has("object")) try {
		return JSON.parse(text);
	} catch (error) {
		const list = of.find((one) => one.type === "array");
		if (list && choices(list.items ?? {}).of.every((one) => one.type === "string")) return text.split(",").map((one) => one.trim()).filter(Boolean);
		throw new Fail(`--${name} takes JSON (${formWords(form)}), and this is not JSON: ${error instanceof Error ? error.message : ""}`);
	}
	return text;
}
function typedAction(info, words, readFile) {
	let action = {};
	const single = {};
	const known = new Map(info.fields.map((field) => [field.name, field]));
	for (let at = 0; at < words.length; at++) {
		const word = words[at];
		if (!word.startsWith("--")) throw new Fail(`${JSON.stringify(word)} is not a field: each is said as --field value.`, `sri actions ${info.type} lists the fields.`);
		const [flag, inline] = word.slice(2).split(/=(.*)/s);
		const name = camel(flag);
		if (name === "json" || name === "file") {
			const text = inline ?? words[++at];
			if (text === void 0) throw new Fail(`--${name} needs ${name === "json" ? "JSON" : "a file"}.`);
			let read;
			try {
				read = JSON.parse(name === "json" ? text : readFile(text));
			} catch (error) {
				throw new Fail(`${name === "json" ? "What --json was given" : text} is not JSON: ${error instanceof Error ? error.message : ""}`);
			}
			if (read === null || typeof read !== "object" || Array.isArray(read)) throw new Fail(`--${name} takes a JSON object: the action's fields.`);
			action = {
				...action,
				...read
			};
			continue;
		}
		const field = known.get(name);
		if (!field) throw new Fail(`${info.type} has no field ${JSON.stringify(name)}.`, `It has: ${[...known.keys()].join(", ") || "none"}. (sri actions ${info.type})`);
		const next = words[at + 1];
		let text = inline;
		if (text === void 0 && next !== void 0 && !/^--[a-zA-Z]/.test(next)) {
			text = next;
			at++;
		}
		if (text === void 0) {
			if (!choices(field.form).of.some((one) => one.type === "boolean")) throw new Fail(`--${name} needs a value: ${formWords(field.form)}.`);
			single[name] = true;
			continue;
		}
		if (text === "-" || text.startsWith("@") && text.length > 1) text = readFile(text === "-" ? "-" : text.slice(1));
		single[name] = typed(text, field.form, name);
	}
	return {
		...action,
		...single,
		type: info.type
	};
}
function withIds(value, form, resolve, field = "") {
	if (typeof value === "string") return isId(form) ? resolve(value, field) : value;
	if (Array.isArray(value)) {
		const list = choices(form).of.find((one) => one.type === "array");
		return list?.items ? value.map((one) => withIds(one, list.items, resolve, field)) : value;
	}
	if (value !== null && typeof value === "object") {
		const shape = choices(form).of.find((one) => one.type === "object");
		return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, shape?.properties?.[key] ? withIds(inner, shape.properties[key], resolve, key) : inner]));
	}
	return value;
}
function checked(action) {
	const read = sriActionSchema.safeParse(action);
	if (read.success) return read.data;
	const info = actionNamed(String(action.type));
	throw new Fail(`That is not what ${String(action.type)} takes:`, [...read.error.issues.map((issue) => {
		const field = info?.fields.find((one) => one.name === issue.path[0]);
		return `  ${issue.path.length > 0 ? `${issue.path.join(".")}: ` : ""}${field && issue.path.length === 1 ? `${action[field.name] === void 0 ? "it is needed, and " : ""}it takes ${formWords(field.form)}` : issue.message}`;
	}), `sri actions ${String(action.type)} lists the fields.`]);
}
// sri-cli/src/show.ts
var shown = {
	question: "topic",
	plan: "meeting",
	task: "to-do",
	paper: "artifact",
	person: "person"
};
var kindWord = (kind) => shown[kind] ?? kind;
var said = {
	topic: "question",
	topics: "question",
	questions: "question",
	meeting: "plan",
	meetings: "plan",
	plans: "plan",
	todo: "task",
	todos: "task",
	"to-do": "task",
	"to-dos": "task",
	step: "task",
	steps: "task",
	tasks: "task",
	artifact: "paper",
	artifacts: "paper",
	papers: "paper",
	people: "person",
	persons: "person",
	projects: "project",
	answers: "answer",
	events: "event",
	owner: "person",
	member: "project",
	follow: "plan"
};
var kindSaid = (word) => said[word] ?? word;
var uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
var isUuid = (value) => typeof value === "string" && uuid.test(value);
var short = (id) => id.slice(0, 8);
var quote = (value) => JSON.stringify(value);
var plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
var brief = (value, most = 90) => {
	const line = value.replaceAll(/\s+/g, " ").trim();
	return line.length > most ? `${line.slice(0, most - 1)}…` : line;
};
var singular = (key) => key === "people" ? "person" : key === "series" ? key : key.replace(/ies$/, "y").replace(/s$/, "");
function indexOf(library) {
	const things = /* @__PURE__ */ new Map();
	const walk = (value, key, within) => {
		if (Array.isArray(value)) {
			for (const one of value) walk(one, key, within);
			return;
		}
		if (value === null || typeof value !== "object") return;
		const raw = value;
		let here = within;
		if (isUuid(raw.id)) {
			const label = [
				raw.title,
				raw.text,
				raw.label,
				raw.name,
				raw.url
			].find((one) => typeof one === "string" && one !== "");
			here = {
				id: raw.id,
				kind: singular(key),
				label: typeof label === "string" ? label : "",
				raw,
				in: within
			};
			if (!things.has(raw.id)) things.set(raw.id, here);
		}
		for (const [inner, child] of Object.entries(raw)) walk(child, inner, here);
	};
	for (const [key, value] of Object.entries(library)) walk(value, key, void 0);
	return things;
}
var naming = (thing) => `${kindWord(thing.kind)} ${thing.label === "" ? "" : `${quote(brief(thing.label, 60))} `}(${short(thing.id)})`;
function pick(things, word, kinds = [], what = "thing", within) {
	const all = [...things.values()];
	const lower = word.trim().toLowerCase();
	if (lower === "") throw new Fail(`Say which ${what}: its id, or its name.`);
	const exact = things.get(lower);
	if (exact) return exact;
	const sets = [
		/^[\da-f-]{4,}$/.test(lower) ? all.filter((one) => one.id.startsWith(lower)) : [],
		all.filter((one) => one.label.toLowerCase() === lower),
		all.filter((one) => one.label.toLowerCase().includes(lower))
	];
	for (const found of sets) {
		const likely = found.filter((one) => kinds.includes(one.kind));
		let narrowed = likely.length > 0 ? likely : found;
		const project = narrowed.find((one) => one.kind === "project");
		if (project && narrowed.every((one) => one === project || one.raw.projectId === project.id || one.in?.id === project.id)) narrowed = [project];
		const inside = narrowed.filter((one) => one.raw.projectId === within || one.in?.id === within);
		narrowed = inside.length === 1 ? inside : narrowed;
		if (narrowed.length === 1) return narrowed[0];
		if (narrowed.length > 1) throw new Fail(`${quote(word)} is more than one ${what}:`, [
			...narrowed.slice(0, 12).map((one) => `  ${naming(one)}`),
			...narrowed.length > 12 ? [`  and ${narrowed.length - 12} more`] : [],
			"Say it by its id."
		]);
	}
	throw new Fail(`There is no ${what} ${quote(word)}.`, "sri projects lists the projects, and sri show PROJECT what is in one.");
}
function lines(value, name, all = false, indent = "") {
	const empty = (one) => one === null || one === "" || one === void 0 || Array.isArray(one) && one.length === 0 || typeof one === "object" && one !== null && !Array.isArray(one) && Object.values(one).every((inner) => empty(inner));
	const scalar = (one) => {
		if (isUuid(one)) {
			const named = name(one);
			return named === void 0 ? one : `${short(one)} (${named})`;
		}
		return typeof one === "string" ? one : JSON.stringify(one);
	};
	const out = [];
	const field = (key, one, lead, rest) => {
		if (typeof one === "string" && one.includes("\n")) {
			out.push(`${lead}${key}: |`);
			for (const line of one.split("\n")) out.push(`${rest}  ${line}`);
		} else if (Array.isArray(one) && !empty(one)) {
			if (one.every((each) => typeof each !== "object" || each === null)) out.push(`${lead}${key}: ${one.map((each) => scalar(each)).join(", ")}`);
			else {
				out.push(`${lead}${key}:`);
				for (const each of one) {
					const inner = lines(each, name, all, `${rest}    `);
					if (inner.length > 0) out.push(`${rest}  - ${inner[0].trimStart()}`, ...inner.slice(1));
				}
			}
		} else if (typeof one === "object" && one !== null && !empty(one)) out.push(`${lead}${key}:`, ...lines(one, name, all, `${rest}  `));
		else out.push(`${lead}${key}: ${empty(one) ? "" : scalar(one)}`.trimEnd());
	};
	if (value === null || typeof value !== "object" || Array.isArray(value)) return [`${indent}${scalar(value)}`];
	for (const [key, one] of Object.entries(value)) if (all || !empty(one)) field(key, one, indent, indent);
	return out;
}
var same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
var keyOf = (one) => {
	if (one === null || typeof one !== "object") return;
	const raw = one;
	return [
		raw.id,
		raw.personId,
		raw.questionId
	].find((key) => typeof key === "string");
};
var identified = (value) => Array.isArray(value) && value.length > 0 && value.every((one) => keyOf(one) !== void 0);
var labelOf = (raw) => {
	const label = [
		raw.title,
		raw.text,
		raw.label,
		raw.name,
		raw.url
	].find((one) => typeof one === "string" && one !== "");
	return `${typeof label === "string" ? `${quote(brief(label, 60))} ` : ""}(${short(String(raw.id))})`;
};
function differences(before, after, name, indent = "  ") {
	const out = [];
	const word = (value) => value === null || value === void 0 || value === "" ? "nothing" : isUuid(value) ? `${short(value)}${name(value) === void 0 ? "" : ` (${name(value)})`}` : typeof value === "string" ? quote(brief(value, 240)) : brief(JSON.stringify(value), 240);
	const a = before ?? {};
	const b = after ?? {};
	for (const key of /* @__PURE__ */ new Set([...Object.keys(a), ...Object.keys(b)])) {
		const was = a[key];
		const is = b[key];
		if (same(was, is)) continue;
		if (typeof was === "string" && typeof is === "string" && (was.includes("\n") || is.includes("\n"))) {
			const old = new Set(was.split("\n"));
			const now = new Set(is.split("\n"));
			const added = is.split("\n").filter((line) => !old.has(line));
			const gone = was.split("\n").filter((line) => !now.has(line));
			out.push(`${indent}${key}: ${plural(added.length, "line")} added, ${gone.length} taken out`, ...added.slice(0, 12).map((line) => `${indent}  + ${brief(line, 100)}`), ...gone.slice(0, 12).map((line) => `${indent}  - ${brief(line, 100)}`));
		} else if (identified(was) || identified(is)) {
			const old = new Map((identified(was) ? was : []).map((one) => [keyOf(one), one]));
			const now = new Map((identified(is) ? is : []).map((one) => [keyOf(one), one]));
			const called = (id, one) => `${typeof one.id === "string" ? labelOf(one) : name(id) ?? short(id)}${typeof one.projectId === "string" && name(one.projectId) ? ` in ${name(one.projectId)}` : ""}`;
			out.push(`${indent}${key}:`);
			for (const [id, one] of now) {
				const earlier = old.get(id);
				if (!earlier) out.push(`${indent}  added ${called(id, one)}`);
				else if (!same(earlier, one)) out.push(`${indent}  changed ${called(id, one)}`, ...differences(earlier, one, name, `${indent}    `));
			}
			for (const [id, one] of old) if (!now.has(id)) out.push(`${indent}  taken out ${called(id, one)}`);
		} else out.push(`${indent}${key}: ${word(was)} -> ${word(is)}`);
	}
	return out;
}
// sri-cli/src/main.ts
var notForAgents = {
	agents: "What agents may see and have done is the person's own to say, in the app under Agents.",
	"agents-keep": "It is the app's own note of which projects it keeps on the service for agents.",
	"sync-people": "The tool does it itself at every command, from the people the service lists.",
	"channel-people": "It is the app's note of who is in a Zulip channel, which only the app can read.",
	"visit-project": "It notes when the person last opened a project on their own computer.",
	"plan-reminded": "It is the app's own note that it has reminded a meeting's people of the memo. That reminder is sent by the app of the person whose meeting it is, or by Zulip for it, and by nobody else: writing the note would only stop it.",
	"plan-scheduled": "It is the app's own note of which reminders of a memo wait in Zulip as scheduled messages. Only the app of the person whose meeting it is schedules them, from that person's own account, and takes them back."
};
var writtenByTool = { by: "not yours to say. The tool writes the person's name and that the change was made through you." };
var appDoes = {
	"delete-project": (action) => ({
		do: "delete-project",
		args: { project: "id" in action ? action.id : "" }
	}),
	"delete-paper": (action) => ({
		do: "act",
		args: { action }
	}),
	"plan-reading": (action) => ({
		do: "act",
		args: { action }
	})
};
var guide = `sri: a person's SRI (Central Command in the Iliad app) from a command line.

You work in it for the person who signed you in: their projects with notes,
to-dos, topics and answers, their planned meetings, events and sprint. Their
app need not be open. Everyone in a project sees a change in their app
within a quarter of a minute, marked as made through you.

Start
  sri login                 begins the sign-in; sri help login says how it goes
  sri whoami                who you work for, and what you may see and do
  sri projects              their projects
  sri show THING            a project with what is in it, or any one thing
                            whole: a topic, a meeting, a to-do, an answer...
  sri list KIND [--project PROJECT]
                            topics, meetings, todos, answers, events,
                            artifacts, people, projects
  sri coming                meetings, events and to-dos that are ahead
  sri notes PROJECT         a project's notes
  sri library --json        everything, as the app keeps it

Change
  sri actions               every change there is, one line each
  sri actions TYPE          one of them: what it does and its fields
  sri act TYPE --field value ...
                            makes that change. This is the same list of
                            actions the app's own buttons use, read out of
                            the app's code, so it is never behind the app.
  sri notes append PROJECT TEXT      (or @FILE, or - for standard input)
  sri notes replace PROJECT --old TEXT --new TEXT
  sri notes set PROJECT TEXT

A THING or a field that takes an id is said by its id, the first characters
of its id, its name, or a part of its name that only it has; "me" is the
person. --json after any command gives its answer as JSON.

Keeping track
  sri changes               what others changed since you last asked
  sri log                   what you changed
  sri restore N             puts back what change N of the log removed

After a meeting (sri help follow-up)
  sri meeting waiting | context MEETING | propose MEETING FILE
  sri meeting missing-memos

Posts, reminders and the calendar (sri help due)
  sri due                   what is owed or due outside the library, and
                            does what it can of it (a memo's reminder is
                            the person's app's alone: it is only listed)
  sri posts PROJECT         what the bot posted for the person there
  sri meeting event MEETING the event to make of a meeting in the calendar

Votes (sri help votes)
  sri vote topic|message MESSAGE up|down|none
  sri scores --topics MESSAGE,... --messages MESSAGE,...
  sri top [--kind topic|message] [--days N]
  sri votes                 the person's votes that an agent cast

What only the person's app can do (sri help app)
  sri app ...               the calendar, a post in Zulip, files, meetings
                            that were held
  sri file list | get ARTIFACT [--out FILE] | put FILE
  sri held [MEETING] [--transcript]

Also: sri people [PART OF A NAME], sri agents, sri logout, sri help TOPIC
(login, act, follow-up, due, votes, app, everything).`;
var details = {
	login: `sri login [--name NAME] [--service URL]
sri login --finish [--wait SECONDS]

Signing in takes the person's consent. "sri login" prints a sentence; the
person sends it, exactly as printed, as a direct message to the overlay's
bot in Zulip. Then "sri login --finish" completes it (it waits up to 90
seconds for the bot to have the sentence; --wait says how long). The sign-in
lasts 90 days or until the person ends it in the app, under Agents.
--name is what your changes are marked with ("Claude on <this machine>" if
you do not say). You see the projects the person is in. Whether you also see
what is in no project (events, the sprint, topics outside projects,
artifacts, meetings that were held) and whether their app acts for you is
theirs to switch on, in the app under Agents; sri whoami says how it stands.`,
	act: `sri actions [TYPE] [--json]
sri act TYPE [--field value ...] [--json JSON] [--file FILE] [--wait SECONDS]

"sri actions" lists every change the app can make, "sri actions TYPE" one
of them with its fields. The list is read out of the app's own code.

"sri act TYPE" makes the change. Each field is said as --field value:
  - a field that takes an id takes the id, its first characters, the name
    of the thing, or "me" for the person;
  - true/false, numbers and null are said as such; --field alone is true;
  - a list or an object is said as JSON; a list of words also with commas;
  - @FILE as a value is the text of that file, - the text of standard input.
--json '{"field": ...}' or --file FILE gives fields as one JSON object
instead, or as well.
A field the action needs and you leave out is nothing or empty where it may
be and the action makes something new ("sri act ask --text T --projectId P"
needs no --detail), and otherwise is taken from the thing as it
stands, where the thing has it: "sri act save-plan --id MEETING --title T"
changes the title and leaves day, time and length as they are. "by", where
an action has it, is written by the tool: the person's name, and that it
was done through you.
The tool brings the library up to date, makes the change with the app's own
code, and sends it; it then says what changed, with the id of what was
made. If someone else changed the same thing meanwhile the two are brought
together as the app does it.
A change to something that is kept only on the person's computer is left
as a request for their app, which does it when it is open (sri help app);
--wait SECONDS waits for its answer.
What the app refuses the person it refuses you, since it is the app's own
code that makes the change: in a project the person only observes nothing
is changed, and a project has one manager (appointing someone makes
whoever was manager a member). A project the person is taken out of, or
that is deleted on the service, is gone from here at your next command,
and the tool says so.
Where the app, after a change a person makes in it, also opens a thread in
Zulip (for a project's first meeting, for a new topic), the same happens
for yours: the overlay's bot posts it, marked as for the person and through
you, and the tool says so. Where the bot cannot (it is not in a private
channel, say), the tool says that too and notes it on the project as owed
(sri help due). Nothing is skipped without a word.`,
	due: `sri due [--list]
sri meeting event MEETING [--look]

Some of what the app does is outside the library: it opens the thread a
project's meetings are posted in, opens a topic's own thread, says in a
meeting's thread that proposals are ready, and puts a meeting in Google
Calendar. With the person's app closed, the first three are posted by the
overlay's bot, under a first line of the bot's own: "For NAME, via their
Claude (YOUR NAME)." A topic's thread is named after the topic's first 60
characters. A post you bring about by a
change is made at once; what is due by the clock (the note about
proposals, for the meetings the person owns) is made by "sri due",
which is worth running whenever you work and on a schedule. It also lists,
apart, the meetings nobody owns that have proposals nobody has decided:
nothing is posted for those, since the note is the owner's, so tell the
person.
The person is told of every post made for them: a post in a channel
mentions them in its first line. "sri posts PROJECT" lists what
the bot posted for the person in a project (where and when, not the text).
What could not be done is kept on its project as owed, with why and since
when (sri show PROJECT lists it under "owed"). "sri due" tries each again,
and the person's app does it when it is next open. --list only lists.
"sri act owed-drop" takes off something that is not wanted after all.
The reminder that a checkpoint's memo is due is not yours, and not the
bot's: it is the app's alone, of the person whose meeting it is. That app
puts it in Zulip ahead of time, as direct messages scheduled from the
person's own account, and Zulip sends them a day before the meeting whether
or not any app is open; where none was scheduled, that app sends it when it
is open. It goes only to the people of a project whose Zulip channel is
private, which only the app can tell. The tool never sends it, never
schedules it and never notes it as owed. "sri due" lists, apart, the
person's own checkpoints whose memo is due and not written, with whether
reminders wait in Zulip; "sri meeting missing-memos" lists such checkpoints
whoever owns them. What you can do about one is write the memo (sri act
plan-memo) if you have what it takes, or tell the person.
The calendar is different: no bot can make an event in the person's own
calendar. "sri meeting event MEETING" gives the exact event to make (name,
description, start, end, who is invited) and notes it as owed (--look only
shows it). If you can
reach the person's Google Calendar yourself (a connector), make the event
there and link it with the "sri act plan-attach" line it prints; then it
is owed no more. If you cannot, leave it: the person's app makes it when
it is next open, where they let it act for agents (sri whoami says
whether they do; the tool says so each time). "sri app calendar" asks the
app for the same outright and is refused where it does not act for agents;
it is also how an event that exists is cancelled.`,
	votes: `sri vote topic|message MESSAGE up|down|none
sri scores [--topics MESSAGE,...] [--messages MESSAGE,...]
sri top [--kind topic|message] [--stream CHANNEL-NUMBER] [--days N] [--limit N]

The overlay lets each person vote a topic or a message in a public channel
up or down, once. You cast, change and withdraw the person's own vote: it
is their one vote, never a second, and it is recorded as cast through you.
A MESSAGE is its number in Zulip or a link to it (ending in /near/NUMBER);
a topic is voted on by its first message. "scores" gives the sum of votes
and the person's own vote for each; "top" the highest-scored. A vote on
the person's own message or topic is not counted, and the service says so.
Vote as the person told you to, or would: it stands as theirs. A person's
agents together cast, change or withdraw at most 50 votes in 24 hours for
them; the service refuses more and says the count. "sri votes" lists the
person's votes that an agent cast; they see the same list in the app, under
Agents, and can withdraw each there.`,
	"follow-up": `sri meeting waiting [PROJECT] [--unowned] [--all]
sri meeting context MEETING
sri meeting propose MEETING FILE [--check] [--replace] [--not-held]
sri meeting missing-memos [PROJECT]

After a meeting took place, what follows from it is proposed and a person
decides: you put cards on the meeting, each one thing that would change, and
in the app someone in the meeting says yes or no to each. Yes does what the
card says; until then nothing but the cards has changed.

"waiting" lists the meetings that wait for it: those the person owns whose
start has passed, or that are marked held, and that have no cards yet.
--unowned adds meetings that are nobody's; --all those that have cards.

"context" gives what to hold the transcript against, as the app itself
would send it to a drafter: the meeting with its people and agenda, the
commitments of the meeting before it, the project's other open to-dos, the
people who can be named, the project's topics ("questions") with their ids,
the sprint's charter, the next meeting's day, and the cards already there.

"propose" puts cards on the meeting. FILE is JSON ("-": standard input):
  {"from": "the transcript of 12 January", "cards": [ CARD, ... ]}
A CARD is one of the app's proposals; "sri meeting propose --form" prints
their exact form. In short:
  {"kind": "outcome", "question": ID, "text": T}    agreed on an agenda topic
  {"kind": "todo", "text": T, "owner": NAME or "", "due": DAY or null}
  {"kind": "status", "step": ID, "status": "done"|"risk"|"renegotiated"|"open",
   "text": T, "due": DAY or null}                   where a to-do stands
  {"kind": "decision", "text": T}
  {"kind": "answer", "question": ID, "text": T}     an answer to a topic
  {"kind": "meeting", "title": T, "date": DAY or null, "time": "HH:MM" or null,
   "questions": [ID, ...], "people": [{"name": NAME, "role": T}, ...]}
  {"kind": "charter", "object": T, "hypothesis": T, "success": T,
   "deliverables": T, "criteria": T, "decisionDay": DAY or null}
  {"kind": "post", "text": T}                       the summary for the thread
Each may have "source": a few words of your own on what it rests on.
The whole file is checked first; if one card is wrong nothing is put on the
meeting, and the tool names the card and says why (a day that is not one,
someone who is not among the people "context" gives, a topic or to-do that
is not the project's). --check does only that, and prints the cards as the
app would keep them. Cards nobody has decided yet are in the way: the tool
refuses unless you say --replace. The meeting is marked as held unless
--not-held.
You do not carry out what you propose, and you do not post in Zulip.
Saying yes to a card (sri act follow-accept) and approving a charter are the
person's own: the tool refuses them unless the person has let agents say
yes for them (sri whoami says). No is said with follow-card.

"missing-memos" lists the checkpoints whose memo is due and not written.`,
	app: `sri app list | show ID
sri app DO [--key value ...] [--about TEXT] [--wait SECONDS]
sri file list | get ARTIFACT [--out FILE] | put FILE
sri held [MEETING] [--transcript]

Some things only the person's app can do, because they are on the person's
computer or under their own sign-in to Google or Zulip. Where the person
allows it ("Let them act through this app", under Agents), you leave a
request and their app carries it out when it is open, with the code of the
button a person would press, and writes back how it went.
  sri app calendar --meeting MEETING --what send|cancel
      a planned meeting into Google Calendar (or its invitation brought up
      to date), or its event cancelled. Cancelling deletes the event in the
      calendar and tells everyone invited, so the tool asks for it only for
      an event the app itself made: one that was linked to is the person's
      to cancel. No action of the tool deletes a calendar event. A meeting
      that is in the calendar is deleted (sri act delete-plan) once its
      event was cancelled this way, or with --events keep, which leaves
      the event in Google Calendar as it is, for those invited.
  sri app post-meeting --meeting MEETING
      the meeting posted as a thread in its project's Zulip channel
  sri app delete-project --project PROJECT
  sri app add-artifact --upload ID --fileName NAME [--title T] [--project P]
      [--answer ANSWER]    a file you put on the service ("sri file put")
      taken in as an artifact, or as an answer's file
  sri app held --meeting ID --what WHAT ...   a held meeting marked, its
      notes changed, a research meeting's shared notes reviewed. Approving
      those notes and publishing them (approve, drive, collection) are the
      person's own yes: refused unless they let agents say yes for them.
  sri app act --action JSON        any action, run by the app
"sri app list" shows what was asked and how each went; --wait SECONDS waits
for the answer. sri whoami says when the app was last seen.

"sri file" reads the files of the person's artifacts. An artifact in a
project is shared with the people of that project, and its file is kept on
the service for them once an app that has it has run: those you list and
fetch like the project itself. The artifacts that are in no project, and
"sri file put", take the person letting agents see everything; "sri held" the
meetings that were recorded on their computer, with notes and, with
--transcript, what was said.`
};
details.everything = [guide, ...Object.values(details)].join("\n\n");
var sections = [
	"projects",
	"questions",
	"answers",
	"plans",
	"events",
	"papers"
];
function nearest(word, words) {
	return words.find((one) => one.startsWith(word) || word.startsWith(one)) ?? words.find((one) => one.includes(word) || word.includes(one));
}
function parse(words, flags) {
	const args = [];
	const opts = {};
	for (let at = 0; at < words.length; at++) {
		const word = words[at];
		if (!word.startsWith("--") || word === "--") {
			args.push(word);
			continue;
		}
		const [name, inline] = word.slice(2).split(/=(.*)/s);
		const kind = flags[name];
		if (kind === void 0) throw new Fail(`There is no option --${name} here.`, Object.keys(flags).length > 0 ? `There is: ${Object.keys(flags).map((one) => `--${one}`).join(", ")}.` : []);
		if (kind === "flag") opts[name] = "yes";
		else {
			const value = inline ?? words[++at];
			if (value === void 0) throw new Fail(`--${name} needs a value.`);
			opts[name] = value;
		}
	}
	return {
		args,
		opts
	};
}
async function run(argv, world = {}) {
	const environ = world.environ ?? process.env;
	const out = [];
	const say = (line = "") => {
		out.push(line);
	};
	const home = world.home ?? environ.SRI_HOME ?? path.join(environ.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config"), "sri-cli");
	const now = world.now ?? (() => /* @__PURE__ */ new Date());
	const sleep = world.sleep ?? (async (ms) => new Promise((resolve) => {
		setTimeout(resolve, ms);
	}));
	const readFile = (name) => {
		try {
			return (name === "-" ? (world.stdin ?? (() => fs.readFileSync(0, "utf8")))() : fs.readFileSync(name, "utf8")).replace(/\r?\n$/, "");
		} catch (error) {
			throw new Fail(`Cannot read ${name === "-" ? "standard input" : name}: ${error instanceof Error ? error.message : ""}`);
		}
	};
	const kept = (name) => {
		try {
			return JSON.parse(fs.readFileSync(path.join(home, name), "utf8"));
		} catch {
			return;
		}
	};
	const keep = (name, value) => {
		fs.mkdirSync(home, {
			recursive: true,
			mode: 448
		});
		const file = path.join(home, name);
		fs.writeFileSync(`${file}.tmp`, JSON.stringify(value, null, 2), { mode: 384 });
		fs.renameSync(`${file}.tmp`, file);
	};
	const forget = (name) => {
		fs.rmSync(path.join(home, name), {
			recursive: true,
			force: true
		});
	};
	let session = kept("session.json") ?? {};
	const store = new SriStore(path.join(home, "library"));
	const share = new SriShare(store, "agent");
	let json = false;
	let result;
	const notes = [];
	const serviceAddress = (said) => said ?? environ.SRI_SERVICE ?? session.service ?? "https://mcp.iliad.ac/overlay";
	const token = () => environ.SRI_TOKEN ?? session.token;
	async function ask(method, address, body, as = {}) {
		const where = serviceAddress(as.service);
		try {
			return await (world.request ?? transport(where, environ))(method, address, body, as.token ?? token());
		} catch (error) {
			if (error instanceof Fail) throw error;
			throw new Fail(`Cannot reach the overlay service at ${where}: ${error instanceof Error ? error.message : ""}.`, ["If this machine reaches the internet through a proxy, set HTTPS_PROXY.", "The service's address comes from --service at sign-in, or SRI_SERVICE."]);
		}
	}
	const refusal = (answer) => {
		const detail = object({ detail: string() }).safeParse(answer.body);
		return detail.success ? detail.data.detail : `the service answered ${answer.status}`;
	};
	let sent = 0;
	const asked = async (method, address, body) => {
		if (!token()) throw new Fail("Not signed in.", ["Sign in with: sri login", "(sri help login says how it goes.)"]);
		const answer = await ask(method, address, body);
		if (answer.status === 401) throw new Fail("The sign-in has ended: it lasts 90 days, or until the person ends it.", "Sign in again with: sri login");
		if (answer.status === 404 && address === "/projects") throw new Fail(`The overlay service at ${serviceAddress()} does not keep projects yet.`, `The service at ${defaultService} does: sign in there with sri login --service ${defaultService}`);
		if (method !== "GET" && answer.status === 200) {
			const taken = object({ results: array(object({ accepted: boolean() })) }).safeParse(answer.body);
			sent += taken.success ? taken.data.results.filter((one) => one.accepted).length : 1;
		}
		return {
			status: answer.status,
			body: answer.body
		};
	};
	async function call(method, address, body) {
		const answer = await asked(method, address, body);
		if (answer.status < 200 || answer.status > 299) {
			const why = refusal(answer);
			throw new Fail(`${why.charAt(0).toUpperCase()}${why.slice(1)}.`);
		}
		return answer.body;
	}
	const documents = (library) => {
		const all = /* @__PURE__ */ new Map();
		for (const project of library.projects) for (const [key, body] of sharedDocs(library, project.id)) all.set(`${project.id} ${key}`, JSON.stringify(body));
		for (const [key, body] of spaceDocs(library, [], "")) all.set(`${library.agents.space} ${key}`, JSON.stringify(body));
		return all;
	};
	const touched = (before, after) => {
		const was = documents(before);
		const is = documents(after);
		return new Set([...was.keys(), ...is.keys()].filter((key) => was.get(key) !== is.get(key)));
	};
	async function sync(changed = /* @__PURE__ */ new Set()) {
		const send = /* @__PURE__ */ new Set([...changed, ...kept("owed.json") ?? []]);
		if (send.size > 0) keep("owed.json", [...send]);
		if (!token()) await asked("GET", "/auth/me");
		const whose = {
			service: serviceAddress(),
			user: session.user_id ?? 0
		};
		if (JSON.stringify(kept("library/whose.json") ?? whose) !== JSON.stringify(whose)) {
			forget("library");
			forget("log.json");
			forget("noted.json");
			forget("owed.json");
		}
		const me = object({ user_id: number().int().positive() }).parse(await call("GET", "/auth/me")).user_id;
		const people = object({ people: array(object({
			user_id: number(),
			name: string()
		})) }).parse(await call("GET", "/people")).people.filter((one) => Number.isInteger(one.user_id) && one.user_id > 0 && one.name.trim() !== "" && one.name.trim().length <= 120);
		store.act({
			type: "sync-people",
			me,
			people: people.slice(0, 5e3).map((one) => ({
				zulipId: one.user_id,
				name: one.name,
				email: ""
			}))
		});
		keep("library/whose.json", whose);
		const { problem, gone } = await shareRound(asked, async (step) => {
			const done = share.step(step);
			const id = "id" in step ? step.id : "";
			return {
				...done,
				changes: done.changes.filter((change) => send.has(`${id} ${change.kind}/${change.id}`))
			};
		}, refusal, "the service does not list the person's Zulip account");
		for (const one of gone) {
			const note = `${quote(one.title)} is no longer the person's on the service (they were taken out of it, or it was deleted), so it is gone from here too.`;
			if (!notes.includes(note)) notes.push(note);
		}
		if (problem !== "") throw new Fail(`Not up to date with the service: ${problem}.`);
		forget("owed.json");
		return store.read();
	}
	const namer = (things) => (id) => {
		const thing = things.get(id);
		return thing ? `${kindWord(thing.kind)}${thing.label === "" ? "" : ` ${quote(brief(thing.label, 50))}`}` : void 0;
	};
	const place = (library) => {
		const { space } = library.agents;
		const about = space === null ? void 0 : share.seen(space).get(`space/${space}`);
		return space === null || !about ? void 0 : {
			id: space,
			act: about.body.act === true,
			approve: about.body.approve === true,
			seenAt: typeof about.body.seenAt === "string" ? about.body.seenAt : ""
		};
	};
	const needPlace = (library, asking = false) => {
		const found = place(library);
		if (!found) throw new Fail(asking ? "Only the person's app can do this, and it takes requests from agents only where the person has switched that on." : "This is in no project, and the person has not let agents see what is in none.", asking ? `They switch on two things in the app, under Agents: "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app".` : `They switch it on in the app, under Agents: "Everything in my ${workspaceName}, not only my projects".`);
		return found;
	};
	const log = () => kept("log.json") ?? [];
	async function askApp(library, request, about, wait) {
		const where = needPlace(library, true);
		if (!where.act) throw new Fail("Only the person's app can do this, and it does not act for agents.", "They switch it on in the app, in SRI under Agents: \"Let them act through this app\".");
		const id = crypto$1.randomUUID();
		const body = agentRequestSchema.parse({
			do: request.do,
			about: about.slice(0, 300),
			by: session.agent ?? "",
			args: request.args,
			askedAt: now().toISOString()
		});
		await call("POST", `/projects/${where.id}/docs`, { changes: [{
			kind: "request",
			id,
			body,
			base: 0
		}] });
		say(`Asked of the person's app (request ${short(id)}): ${about}. It does it when it is open.`);
		result = {
			asked: id,
			do: request.do,
			state: "asked"
		};
		const until = now().getTime() + wait * 1e3;
		while (now().getTime() < until) {
			await sleep(3e3);
			await sync();
			const answer = agentRequestSchema.safeParse(share.seen(where.id).get(`request/${id}`)?.body);
			if (answer.success && answer.data.state !== "asked") {
				say(`The app answered: ${answer.data.state}. ${answer.data.result}`);
				result = {
					asked: id,
					...answer.data
				};
				if (answer.data.state !== "done") throw new Fail(`The app did not do it (${answer.data.state}).`);
				return;
			}
		}
		say(`How it went: sri app show ${short(id)}`);
	}
	async function perform(action, wait = 0) {
		const reason = notForAgents[action.type];
		if (reason !== void 0) throw new Fail(`${action.type} is not an agent's to run. ${reason}`);
		const before = await sync();
		const things = indexOf(before);
		const subject = "id" in action && typeof action.id === "string" ? things.get(action.id) : void 0;
		const about = `${action.type}${subject ? ` of ${naming(subject)}` : ""}`;
		if (sriApprovals.includes(action.type) && !place(before)?.approve) {
			try {
				store.act(action);
			} catch (error) {
				throw new Fail(`${error instanceof Error ? error.message : String(error)} (And ${action.type} is the person's own yes, which they have not said an agent may give.)`);
			}
			const would = store.read();
			store.change((draft) => {
				Object.assign(draft, before);
			});
			if (JSON.stringify(would) === JSON.stringify(before)) throw new Fail(`There is nothing there to say yes to: ${action.type} would change nothing. (It is also the person's own yes, which they have not said an agent may give.)`);
			throw new Fail(`${action.type} is the person's own yes, and they have not said that an agent may give it.`, ["You propose and they decide: this waits for their yes, on the meeting's page in the app. Tell them.", `If they want you to say yes for them, they tick "Let them say yes for me" in the app, under Agents (it takes "Everything in my ${workspaceName}, not only my projects" too). sri whoami says how it stands.`]);
		}
		if (action.type === "plan-follow" && action.follow?.cards.some((card) => card.state !== "proposed" || card.decidedBy !== "" || card.decidedAt !== "")) throw new Fail("A proposal is put on a meeting as proposed, with nobody's decision on it.", "Yes is said to one with follow-accept, no with follow-card.");
		const only = appDoes[action.type];
		if (only) {
			await askApp(before, only(action), about, wait);
			return;
		}
		sent = 0;
		if ((action.type === "add-member" || action.type === "drop-member" || action.type === "member-role") && before.projects.find((one) => one.id === action.id)?.shared) {
			const personId = action.type === "add-member" ? personNamed(before, action.name)?.id : action.personId;
			const members = before.projects.find((one) => one.id === action.id)?.members ?? [];
			if (action.type === "member-role" && action.role !== "owner" && members.some((one) => one.personId === personId && one.role === "owner") && members.every((one) => one.personId === personId || one.role !== "owner")) throw new Fail(sriOneManager);
			const done = personId === void 0 ? void 0 : action.type === "member-role" && action.role === "owner" ? await managerOnService(asked, before, action.id, personId) : await memberOnService(asked, before, action.id, personId, action.type === "add-member" ? "member" : action.type === "drop-member" ? null : action.role);
			if (done === void 0) throw new Fail("Only someone with a Zulip account can be in a project.", "sri people lists them by name.");
			if (done.status !== 200) throw new Fail(`Not changed: ${refusal(done)}.`);
		} else try {
			store.act(action);
		} catch (error) {
			if (error instanceof ZodError) throw new Fail("The app's store refused it:", error.issues.map((issue) => `  ${issue.path.join(".")}: ${issue.message}`));
			const why = error instanceof Error ? error.message : String(error);
			if (/an observer reads a project and changes nothing/.test(why)) throw new Fail(why, "That is said of the person you work for: what they may not change, you may not change for them.");
			throw new Fail(why, action.type === "delete-plan" && /calendar event/.test(why) ? [
				"The app asks the person here whether the event in Google Calendar goes too. You say it:",
				`  --events keep deletes the meeting${action.scope === "one" ? "" : "s"} here and leaves the event in Google Calendar as it is: it stays for those invited, and nobody is told.`,
				"  To have the event deleted as well (Google then emails those invited), cancel it first with: sri app calendar --meeting MEETING --what cancel (sri help app), and delete the meeting after the app has answered."
			] : []);
		}
		const acted = store.read();
		if (sent === 0 && JSON.stringify(acted) === JSON.stringify(before)) {
			say("Nothing changed: it was so already.");
			result = {
				done: true,
				type: action.type,
				changed: [],
				made: []
			};
			return;
		}
		let after;
		try {
			after = await sync(touched(before, acted));
		} catch (error) {
			if (error instanceof Fail) error.hints.push("The change is made here and not sent yet: the next command sends it.");
			throw error;
		}
		if (sent === 0) {
			store.change((draft) => {
				Object.assign(draft, before);
			});
			if (!place(before)) throw new Fail("This changes something that is in no project, or that is kept only on the person's computer, and the person has not let agents reach either.", [`What is in no project (events, the sprint, topics outside projects, artifacts) takes "Everything in my ${workspaceName}, not only my projects", in the app under Agents.`, "What is on their computer their app does when asked, which takes \"Let them act through this app\" as well."]);
			await askApp(before, {
				do: "act",
				args: { action }
			}, about, wait);
			return;
		}
		const named = namer(indexOf(after));
		const view = (library) => Object.fromEntries(sections.map((key) => [key, library[key]]));
		const changed = differences({
			...view(before),
			schedule: before.schedule
		}, {
			...view(after),
			schedule: after.schedule
		}, named);
		const was = indexOf(before);
		const made = [...indexOf(after).values()].filter((one) => !was.has(one.id) && one.kind !== "person").map((one) => ({
			kind: kindWord(one.kind),
			id: one.id,
			label: one.label
		}));
		say(`Done: ${about}.`);
		for (const line of changed) say(line);
		const here = indexOf(acted);
		const removed = [...was.values()].filter((one) => !here.has(one.id) && (one.in === void 0 || here.has(one.in.id)) && (one.in === void 0 ? sections.includes(`${one.kind}s`) : one.kind === "task")).map((one) => ({
			in: one.in === void 0 ? `${one.kind}s` : "tasks",
			of: one.in?.id ?? null,
			thing: one.raw
		}));
		const around = removed.length === 0 ? [] : sections.flatMap((key) => before[key].flatMap((one) => {
			const became = acted[key].find((each) => each.id === one.id);
			return became && JSON.stringify(became) !== JSON.stringify(one) ? [{
				in: key,
				before: one,
				after: became
			}] : [];
		}));
		const entries = [...log().map((entry, at, all) => at < all.length - 40 ? {
			...entry,
			around: []
		} : entry), {
			at: now().toISOString(),
			type: action.type,
			action,
			said: changed,
			removed,
			around
		}].slice(-300);
		keep("log.json", entries);
		logged = true;
		if (removed.length > 0) say(`To put it back: sri restore ${entries.length}`);
		const noted = kept("noted.json");
		if (noted) keep("noted.json", merge3(view(before), noted, view(acted)));
		result = {
			done: true,
			type: action.type,
			changed,
			made
		};
		if (action.type === "paper-share" && action.on || action.type === "save-paper" && action.projectId !== null) {
			const paper = after.papers.find((one) => one.id === action.id);
			if (paper && paperProjects(paper).includes(action.projectId ?? "")) say("The people of that project see the artifact listed. Its file is kept on the service for them once an app that has the file has run: the person's own, or that of whoever added it.");
		}
		if (action.type === "delete-plan" && action.events === "keep" && removed.some((one) => one.thing.event != null)) say("Google Calendar was not touched: the event stays there as it is, for those invited.");
		const effects = [];
		for (const effect of effectsOf(action, after)) {
			const outcome = await settle(effect);
			if (outcome) effects.push(outcome);
		}
		if (effects.length > 0) result = {
			done: true,
			type: action.type,
			changed,
			made,
			effects
		};
	}
	const effectWords = {
		"meetings-thread": "the thread for the project's meetings",
		"topic-thread": "the topic's own thread",
		"memo-reminder": "the reminder that the checkpoint's memo is due",
		"proposals-ready": "the note in the meeting's thread that proposals are ready",
		calendar: "the meeting's event in Google Calendar"
	};
	let logged = false;
	const noteInLog = (said) => {
		const entries = log();
		const last = entries.at(-1);
		if (logged && last) last.said.push(...said);
		else entries.push({
			at: now().toISOString(),
			type: "due",
			action: null,
			said,
			removed: []
		});
		logged = true;
		keep("log.json", entries.slice(-300));
	};
	async function settle(effect) {
		const library = store.read();
		const post = effectPost(library, effect, now());
		const projectId = effectProject(library, effect);
		if (effect.what === "memo-reminder" || post?.to !== "channel" || projectId === void 0) return;
		const what = effectWords[effect.what];
		const outcome = {
			...effect,
			done: false,
			owed: false,
			reason: ""
		};
		const id = `${effect.what}.${effect.about}`;
		const answer = await asked("POST", `/projects/${projectId}/posts`, {
			id,
			stream_id: post.channel.id,
			topic: post.topic,
			content: post.content
		});
		const posted = object({
			message_id: number().optional(),
			silenced: array(string()).optional()
		}).safeParse(answer.body);
		if (answer.status === 200 && posted.success && posted.data.message_id !== void 0) {
			const done = effectDone(library, effect, post, posted.data.message_id);
			let unnoted = "";
			if (done) try {
				store.act(done);
			} catch (error) {
				unnoted = error instanceof Error ? error.message : String(error);
			}
			const told = [
				`Posted in Zulip by the overlay's bot, for the person and marked as through you: ${what}, at ${zulipTopicLink(post.channel, post.topic, posted.data.message_id)}.`,
				...unnoted === "" ? [] : [`  Where it is could not be noted in the library (${unnoted}): tell the person.`],
				"  The person is told: the post's first line mentions them, so Zulip notifies them.",
				`  In the topic ${quote(post.topic)}, under the bot's own first line ("For ${library.people.find((one) => one.id === library.me)?.name ?? "the person"}, via their Claude (${session.agent ?? ""})."), it says:`,
				...(posted.data.silenced ?? []).reduce((text, one) => text.replaceAll(one, `@_${one.slice(1)}`), post.content).split("\n").map((line) => `    ${line}`),
				...(posted.data.silenced ?? []).length > 0 ? [`  The bot notifies nobody in bulk for an agent: ${posted.data.silenced.join(", ")} ${posted.data.silenced.length === 1 ? "was" : "were"} made silent in it (the words stand, nobody is notified by them).`] : []
			];
			for (const line of told) say(line);
			noteInLog(told);
			outcome.done = true;
		} else {
			const why = answer.status === 404 || answer.status === 405 ? object({ detail: literal("Not Found") }).safeParse(answer.body).success || answer.status === 405 ? `the overlay service at ${serviceAddress()} does not post for agents yet` : refusal(answer) : answer.status === 200 ? "the service did not say that it was posted" : refusal(answer);
			try {
				store.act({
					type: "owe",
					projectId,
					what: effect.what,
					about: effect.about,
					reason: why.slice(0, 500),
					via: session.agent ?? ""
				});
			} catch (error) {
				throw new Fail(`Not posted (${what}): ${why}. And it could not be noted as owed: ${error instanceof Error ? error.message : ""}`);
			}
			const told = `Not posted: ${what}, because ${why}. It is noted on the project as owed: the person's app does it when it is next open, and sri due tries it again.`;
			say(told);
			noteInLog([told]);
			outcome.owed = true;
			outcome.reason = why;
		}
		await sync(touched(library, store.read()));
		return outcome;
	}
	const appMakes = (library) => place(library)?.act ? "the person's app makes it when it is next open" : "as things stand nobody else makes it: the person's app does not act for agents (\"Let them act through this app\", under Agents), so it stays owed until they switch that on, make and link the event themselves, or you take it off with sri act owed-drop";
	const eventFor = (library, plan) => {
		const times = planTimes(plan);
		if (!times) throw new Fail(`${quote(plan.title)} has no day and time yet: an event needs both.`, "sri act save-plan --id MEETING --date DAY --time HH:MM gives them.");
		const event = planEventOf(library, plan);
		return {
			meeting: plan.id,
			summary: event.title,
			description: event.description,
			start: times.start.toISOString(),
			end: times.end.toISOString(),
			zone: plan.zone,
			attendees: event.attendees,
			conference: "a Google Meet link, made with the event",
			then: `sri act plan-attach --id ${short(plan.id)} --mine true --occurrence '${JSON.stringify({
				id: "EVENT_ID",
				date: plan.date,
				time: plan.time,
				zone: plan.zone,
				minutes: plan.minutes,
				url: "EVENT_ADDRESS",
				meet: "MEET_LINK"
			})}'`
		};
	};
	const messageId = (word) => {
		const found = /(?:^|\/(?:near|with)\/)(\d+)\/?$/.exec(word ?? "")?.[1];
		if (found === void 0) throw new Fail("Say which message: its number in Zulip, or a link to it (one that ends in /near/NUMBER or /with/NUMBER).", "A topic is voted on by its first message.");
		return Number(found);
	};
	const meant = (library, things, type) => {
		let within;
		const said = (word, field) => {
			if (isUuid(word)) return word;
			if (word === "me") {
				if (library.me === null) throw new Fail("The service did not say who the person is.");
				return library.me;
			}
			return pick(things, word, (/^(?:id|)$/.test(field) ? type.split("-") : [field.replace(/Ids?$/, "")]).map((one) => kindSaid(one)), field === "" || field === "id" ? "thing" : field, within).id;
		};
		return (word, field) => {
			const id = said(word, field);
			if (field === "projectId") within = id;
			return id;
		};
	};
	const one = (library, word, kind) => {
		const found = pick(indexOf(library), word ?? "", [kind], kindWord(kind));
		if (found.kind !== kind) throw new Fail(`${quote(word)} is a ${kindWord(found.kind)}, not a ${kindWord(kind)}: ${naming(found)}.`);
		return found;
	};
	const glance = (thing, things) => {
		const { raw } = thing;
		const marks = [
			"date",
			"time",
			"due",
			"status",
			"type",
			"role"
		].filter((key) => typeof raw[key] === "string" && raw[key] !== "").map((key) => String(raw[key]));
		const owner = typeof raw.ownerId === "string" ? things?.get(raw.ownerId) : void 0;
		if (owner) marks.unshift(owner.label);
		for (const key of [
			"done",
			"held",
			"dismissed"
		]) if (raw[key] === true && !marks.includes(key)) marks.push(key);
		return `${short(thing.id)}  ${brief(thing.label, 100)}${marks.length > 0 ? `  [${marks.join(", ")}]` : ""}`;
	};
	const planOf = (library, word) => {
		const found = one(library, word, "plan");
		return library.plans.find((plan) => plan.id === found.id);
	};
	const seconds = (said, otherwise) => {
		const wait = said === void 0 ? otherwise : Number(said);
		if (!Number.isFinite(wait) || wait < 0 || wait > 600) throw new Fail("--wait is a number of seconds, at most 600.");
		return wait;
	};
	const commands = {
		async help(words) {
			const about = words[0];
			if (about === void 0) say(guide);
			else if (details[about]) say(details[about]);
			else if (actionNamed(about)) for (const line of actionWords(actionNamed(about), writtenByTool)) say(line);
			else throw new Fail(`There is no help on ${quote(about)}.`, [`There is on: ${Object.keys(details).join(", ")}, and on each action (sri actions).`]);
		},
		async login(words) {
			const { opts } = parse(words, {
				finish: "flag",
				wait: "value",
				name: "value",
				service: "value"
			});
			if (opts.finish) {
				const pending = kept("login.json");
				if (!pending) throw new Fail("No sign-in is under way.", "Begin one with: sri login");
				const until = now().getTime() + seconds(opts.wait, 90) * 1e3;
				for (;;) {
					const answer = await ask("POST", "/auth/finish", { code: pending.code }, {
						service: pending.service,
						token: ""
					});
					const done = object({
						token: string(),
						user_id: number(),
						agent: string().optional()
					}).safeParse(answer.body);
					if (answer.status === 200 && done.success) {
						session = {
							service: pending.service,
							token: done.data.token,
							user_id: done.data.user_id,
							agent: done.data.agent ?? pending.name
						};
						keep("session.json", session);
						forget("login.json");
						const library = await sync();
						const me = library.people.find((each) => each.id === library.me);
						say(`Signed in as ${me?.name ?? `Zulip account ${session.user_id}`}, as their agent ${quote(session.agent)}.`);
						say("Their projects: sri projects");
						result = {
							user_id: session.user_id,
							name: me?.name ?? "",
							agent: session.agent
						};
						return;
					}
					if (answer.status !== 404) {
						forget("login.json");
						throw new Fail(`The sign-in did not go through: ${refusal(answer)}.`, "Begin again with: sri login");
					}
					if (now().getTime() >= until) throw new Fail("The bot has not received the sentence yet.", [
						"The person sends it as a direct message to the bot, exactly as it was printed:",
						"",
						`    ${pending.code}`,
						"",
						`to ${pending.bot_name} in Zulip (${pending.bot_url}).`,
						"Then run again: sri login --finish"
					]);
					await sleep(3e3);
				}
			}
			const service = serviceAddress(opts.service);
			const health = await ask("GET", "/health", void 0, {
				service,
				token: ""
			});
			const able = object({
				ok: literal(true),
				agents: boolean().optional()
			}).safeParse(health.body);
			if (health.status !== 200 || !able.success) throw new Fail(`There is no overlay service at ${service} (it answered ${health.status}).`);
			if (able.data.agents !== true) throw new Fail(`The overlay service at ${service} does not let agents sign in yet.`, `The service at ${defaultService} does: sri login --service ${defaultService}`);
			const started = await ask("POST", "/auth/start", { agent: opts.name ?? `Claude on ${(world.hostname ?? os.hostname()).replaceAll(/[^\w.-]/g, "-").slice(0, 40)}` }, {
				service,
				token: ""
			});
			const begun = object({
				agent: string(),
				code: string(),
				bot_name: string(),
				bot_url: string(),
				expires_in: number()
			}).safeParse(started.body);
			if (started.status !== 200 || !begun.success) throw new Fail(`The sign-in could not begin: ${refusal(started)}.`);
			keep("login.json", {
				service,
				name: begun.data.agent,
				code: begun.data.code,
				bot_name: begun.data.bot_name,
				bot_url: begun.data.bot_url
			});
			say(`To sign in, the person you work for sends this, exactly as it is, as a direct message to ${begun.data.bot_name} in Zulip (${begun.data.bot_url}), within ${Math.round(begun.data.expires_in / 60)} minutes:`);
			say("");
			say(`    ${begun.data.code}`);
			say("");
			say("It is their consent, so only they can send it: give them the sentence and the bot's name word for word, and wait until they say it is sent.");
			say("Then run: sri login --finish");
			result = {
				send: begun.data.code,
				to: begun.data.bot_name,
				at: begun.data.bot_url,
				then: "sri login --finish"
			};
		},
		async logout(words) {
			parse(words, {});
			if (session.token) await ask("POST", "/auth/signout");
			session = session.service === void 0 ? {} : { service: session.service };
			keep("session.json", session);
			forget("library");
			forget("log.json");
			forget("noted.json");
			say("Signed out: this agent's sign-in is ended.");
		},
		async whoami(words) {
			parse(words, {});
			const library = await sync();
			const me = library.people.find((each) => each.id === library.me);
			const where = place(library);
			say(`${me?.name ?? "Someone"} (Zulip number ${me?.zulipId ?? "unknown"})${session.agent ? `, as their agent ${quote(session.agent)}` : ""}, at ${serviceAddress()}.`);
			say(`You see their ${plural(library.projects.length, "project")} and can change them with their app closed.`);
			say(where ? `You also see what is in no project (events, the sprint, topics outside projects, artifacts, meetings that were held). ${where.act ? "Their app acts for you when asked (sri help app)" : "Their app does not act for you: that is \"Let them act through this app\", under Agents in SRI"}. It last brought things up to date around ${where.seenAt.slice(11, 16)} UTC on ${where.seenAt.slice(0, 10)}.` : `What is in no project you do not see, and their app does nothing for you when asked: that takes "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app", under Agents in the app.`);
			say(where?.approve ? "You may say yes for them: to a proposal after a meeting (follow-accept) and to a sprint's charter (plan-charter-approve). The record says it was you." : `Saying yes is theirs alone: to a proposal after a meeting and to a sprint's charter. You propose, they decide. ("Let them say yes for me", under Agents in the app, would let you; it takes "Everything in my ${workspaceName}, not only my projects" too.)`);
			result = {
				user_id: me?.zulipId ?? null,
				name: me?.name ?? "",
				agent: session.agent ?? "",
				service: serviceAddress(),
				projects: library.projects.length,
				everything: Boolean(where),
				act: Boolean(where?.act),
				approve: Boolean(where?.approve),
				appSeen: where?.seenAt
			};
		},
		async agents(words) {
			const form = object({ agents: array(object({
				id: number(),
				agent: string(),
				current: boolean().optional(),
				created: number(),
				last_used: number(),
				reach: string().optional()
			})) });
			let listed;
			if (words[0] === "revoke") {
				const id = Number(words[1]);
				if (!Number.isInteger(id)) throw new Fail("Say which, by its number: sri agents revoke ID", "sri agents lists them.");
				listed = form.parse(await call("POST", `/auth/agents/${id}/revoke`));
				say(`Agent ${id} is signed out.`);
			} else if (words.length > 0) throw new Fail(`"sri agents ${words[0]}" is not a command.`);
			else listed = form.parse(await call("GET", "/auth/agents"));
			const day = (at) => (/* @__PURE__ */ new Date(at * 1e3)).toISOString().slice(0, 16).replace("T", " ");
			for (const each of listed.agents) say(`${each.id}  ${each.agent}${each.current ? "  (you)" : ""}  signed in ${day(each.created)}, last active ${day(each.last_used)} UTC${each.reach === void 0 ? "" : `, let in for: ${each.reach}`}`);
			if (listed.agents.length === 0) say("No agent is signed in as this person.");
			result = listed;
		},
		async people(words) {
			const library = await sync();
			const wanted = words.join(" ").toLowerCase();
			const near = new Set(library.projects.flatMap((each) => each.members.map((member) => member.personId)));
			const found = library.people.filter((each) => wanted === "" ? near.has(each.id) || each.id === library.me : each.name.toLowerCase().includes(wanted));
			for (const each of found) say(`${short(each.id)}  ${each.name}${each.zulipId === null ? "  (no Zulip account)" : ""}${each.id === library.me ? "  (the person you work for)" : ""}`);
			if (found.length === 0) say(`Nobody's name has ${quote(words.join(" "))} in it.`);
			if (wanted === "") {
				say("");
				say(`These are in the person's projects. The organization has ${library.people.length}: sri people PART OF A NAME finds one.`);
			}
			result = { people: found };
		},
		async projects(words) {
			parse(words, {});
			const library = await sync();
			if (library.projects.length === 0) say("No project yet. One is made with: sri act create-project --title T --description D");
			const rows = library.projects.map((project) => ({
				id: project.id,
				title: project.title,
				description: project.description,
				todos: project.tasks.filter((task) => !task.done).length,
				topics: library.questions.filter((each) => each.projectId === project.id).length,
				meetings: library.plans.filter((each) => each.projectId === project.id).length,
				people: project.members.length
			}));
			for (const row of rows) say(`${short(row.id)}  ${row.title}  (${plural(row.todos, "open to-do")}, ${plural(row.topics, "topic")}, ${plural(row.meetings, "meeting")}, ${plural(row.people, "person", "people")})`);
			if (rows.length > 0) {
				say("");
				say("sri show PROJECT gives one with what is in it.");
			}
			result = { projects: rows };
		},
		async show(words) {
			const { args, opts } = parse(words, { all: "flag" });
			const library = await sync();
			const things = indexOf(library);
			const named = namer(things);
			const thing = pick(things, args.join(" "));
			const all = opts.all !== void 0;
			say(`${kindWord(thing.kind).charAt(0).toUpperCase()}${kindWord(thing.kind).slice(1)} ${quote(thing.label)}  (id ${thing.id})`);
			const within = thing.in ?? [thing.raw.projectId, thing.raw.questionId].map((id) => typeof id === "string" ? things.get(id) : void 0).find(Boolean);
			if (within) say(`in ${naming(within)}`);
			if (thing.kind !== "project") {
				const answers = library.answers.filter((each) => each.questionId === thing.id);
				const { id: _, ...fields } = thing.raw;
				for (const line of lines(fields, named, all)) say(line);
				if (answers.length > 0) {
					say("");
					say("Its answers:");
					for (const answer of answers) say(`  ${glance(things.get(answer.id))}`);
				}
				result = {
					kind: kindWord(thing.kind),
					...thing.raw,
					...thing.kind === "question" && { answers }
				};
				return;
			}
			const project = library.projects.find((each) => each.id === thing.id);
			const { id: _, tasks, notes, ...rest } = project;
			for (const line of lines(rest, named, all)) say(line);
			const inIt = (kind, key) => [...things.values()].filter((each) => each.kind === kind && each.raw[key] === project.id);
			const part = (title, rows) => {
				say("");
				say(`${title} (${rows.length}):`);
				for (const row of rows) say(`  ${glance(row, things)}`);
			};
			say("");
			say("Notes:");
			for (const line of notes === "" ? ["(none)"] : notes.split("\n")) say(`  ${line}`);
			part("To-dos", tasks.map((task) => things.get(task.id)));
			const topics = inIt("question", "projectId");
			say("");
			say(`Topics (${topics.length}):`);
			for (const topic of topics) {
				const answers = library.answers.filter((each) => each.questionId === topic.id).length;
				say(`  ${glance(topic, things)}${answers > 0 ? `  (${plural(answers, "answer")})` : ""}`);
			}
			part("Meetings", inIt("plan", "projectId"));
			const shared = library.papers.filter((each) => paperProjects(each).includes(project.id));
			if (shared.length > 0) part("Artifacts", shared.map((each) => things.get(each.id)));
			say("");
			say("sri show ID gives any one of these whole.");
			result = {
				project,
				topics: library.questions.filter((each) => each.projectId === project.id),
				meetings: library.plans.filter((each) => each.projectId === project.id),
				artifacts: shared
			};
		},
		async list(words) {
			const { args, opts } = parse(words, { project: "value" });
			const library = await sync();
			const things = indexOf(library);
			const kind = kindSaid(args[0] ?? "");
			const within = opts.project === void 0 ? void 0 : one(library, opts.project, "project").id;
			const members = new Set((library.projects.find((each) => each.id === within)?.members ?? []).map((each) => each.personId));
			const rows = [...things.values()].filter((each) => each.kind === kind && (within === void 0 || each.raw.projectId === within || kind === "paper" && Array.isArray(each.raw.shares) && each.raw.shares.includes(within) || each.in?.id === within || each.id === within || kind === "person" && members.has(each.id)));
			if (rows.length === 0 && !(/* @__PURE__ */ new Set([
				...Object.keys(emptyLibrary()).map((key) => key === "people" ? "person" : key.replace(/s$/, "")),
				"task",
				...[...things.values()].map((each) => each.kind)
			])).has(kind)) throw new Fail(args[0] === void 0 ? "Say what to list: sri list KIND" : `Nothing of the kind ${quote(args[0])} is in the library.`, "Kinds: projects, topics, answers, meetings, todos, events, artifacts, people.");
			for (const row of rows) say(`${glance(row, things)}${row.in && within === void 0 ? `  (in ${brief(row.in.label, 40)})` : ""}`);
			if (rows.length === 0) say("None.");
			result = { [args[0] ?? kind]: rows.map((row) => row.raw) };
		},
		async coming(words) {
			const { opts } = parse(words, { project: "value" });
			const library = await sync();
			const within = opts.project === void 0 ? void 0 : one(library, opts.project, "project").id;
			const today = toDay(now());
			const rows = [];
			const project = (id) => library.projects.find((each) => each.id === id)?.title ?? "";
			for (const plan of library.plans) if (!plan.held && plan.date !== null && plan.date >= today && (within === void 0 || plan.projectId === within)) rows.push({
				day: `${plan.date} ${plan.time ?? ""}`,
				line: `meeting  ${short(plan.id)}  ${plan.title}  (${project(plan.projectId)})`,
				thing: plan
			});
			for (const event of within === void 0 ? upcomingEvents(library.events, today) : []) rows.push({
				day: event.date,
				line: `event    ${short(event.id)}  ${event.label}`,
				thing: event
			});
			for (const each of library.projects) {
				if (within !== void 0 && each.id !== within) continue;
				for (const task of each.tasks) if (!task.done && task.due !== null) rows.push({
					day: task.due,
					line: `to-do    ${short(task.id)}  ${brief(task.text, 80)}  (${each.title})${task.status === "risk" ? "  AT RISK" : ""}${task.due < today ? "  OVERDUE" : ""}`,
					thing: task
				});
			}
			rows.sort((a, b) => a.day.localeCompare(b.day));
			for (const row of rows) say(`${row.day.trim().padEnd(16)}  ${row.line}`);
			if (rows.length === 0) say("Nothing is ahead: no meeting or event with a day, no to-do with one.");
			result = { coming: rows.map(({ day, thing }) => ({
				day: day.trim(),
				...thing
			})) };
		},
		async library(words) {
			parse(words, {});
			const library = await sync();
			const things = [...indexOf(library).values()];
			for (const kind of [
				"project",
				"question",
				"answer",
				"plan",
				"event",
				"paper",
				"person"
			]) say(`${plural(things.filter((each) => each.kind === kind && each.in === void 0).length, kindWord(kind)).replace("persons", "people")}`);
			say("");
			say("sri library --json gives all of it, as the app keeps it.");
			result = library;
		},
		async notes(words) {
			const verb = [
				"append",
				"replace",
				"set"
			].includes(words[0] ?? "") ? words[0] : void 0;
			const { args, opts } = parse(verb ? words.slice(1) : words, {
				old: "value",
				new: "value"
			});
			const library = await sync();
			const found = one(library, args[0], "project");
			const project = library.projects.find((each) => each.id === found.id);
			if (verb === void 0) {
				say(project.notes === "" ? "(no notes)" : project.notes);
				result = {
					id: project.id,
					title: project.title,
					notes: project.notes
				};
				return;
			}
			const given = (text, what) => {
				if (text === void 0) throw new Fail(`Say ${what}: sri help gives the forms.`);
				return text === "-" || text.startsWith("@") && text.length > 1 ? readFile(text === "-" ? "-" : text.slice(1)) : text;
			};
			let notes;
			if (verb === "append") {
				const text = given(args.slice(1).join(" ") || void 0, "what to add");
				notes = project.notes === "" ? text : `${project.notes.replace(/\n+$/, "")}\n${text}`;
			} else if (verb === "set") notes = given(args.slice(1).join(" ") || void 0, "the notes");
			else {
				const old = given(opts.old, "--old, the text to replace");
				const fresh = given(opts.new, "--new, the text to put there");
				const times = project.notes.split(old).length - 1;
				if (old === "" || times !== 1) throw new Fail(times === 0 ? "The notes do not have that text (--old), character for character." : `The notes have that text ${times} times: say more of it, so that it is one place.`, "sri notes PROJECT prints them as they are now.");
				notes = project.notes.replace(old, () => fresh);
			}
			await perform({
				type: "save-project",
				id: project.id,
				title: project.title,
				description: project.description,
				notes,
				tasks: project.tasks
			});
		},
		async actions(words) {
			const { args } = parse(words, {});
			const how = (type) => type in notForAgents ? "not for agents" : type in appDoes ? "the app does it" : "here";
			if (args[0] !== void 0) {
				const info = actionNamed(args[0]);
				if (!info) {
					const near = nearest(args[0], actions().map((each) => each.type));
					throw new Fail(`There is no action ${quote(args[0])}.${near ? ` Did you mean ${near}?` : ""}`, "sri actions lists them.");
				}
				for (const line of actionWords(info, writtenByTool)) say(line);
				if (sriApprovals.includes(info.type)) {
					say("");
					say(`This is the person's own yes: sri act refuses it to an agent unless the person ticked "Let them say yes for me" in the app, under Agents (sri whoami says how it stands).`);
				}
				const follows = effectAfter[info.type];
				if (follows) {
					say("");
					say(`After it, as in the app: ${effectWords[follows]} is opened in Zulip where there is none yet and the project has a channel. With the app closed the overlay's bot posts it, or it is noted as owed (sri help due).`);
				}
				const reason = notForAgents[info.type];
				say("");
				say(reason === void 0 ? info.type in appDoes ? "Only the person's app can do this: sri act leaves it as a request for the app (sri help app)." : `Run it with: sri act ${info.type}${info.fields.filter((field) => field.required && !(field.name in writtenByTool)).map((field) => ` --${field.name} ...`).join("")}` : `Not an agent's to run. ${reason}`);
				result = {
					...info,
					how: how(info.type)
				};
				return;
			}
			for (const info of actions()) {
				const first = /^.*?[.!?](?=\s|$)/s.exec(info.description)?.[0] ?? info.description;
				say(`${info.type.padEnd(22)} ${first}${info.type in notForAgents ? " (Not for agents.)" : ""}`);
			}
			say("");
			say("sri actions TYPE gives one with its fields; sri act TYPE --field value ... runs it.");
			result = { actions: actions().map((info) => ({
				type: info.type,
				description: info.description,
				how: how(info.type),
				fields: info.form
			})) };
		},
		async act(words) {
			const type = words[0];
			const info = type === void 0 ? void 0 : actionNamed(type);
			if (!info) {
				const near = type === void 0 ? void 0 : nearest(type, actions().map((each) => each.type));
				throw new Fail(type === void 0 ? "Say which action: sri act TYPE --field value ..." : `There is no action ${quote(type)}.${near ? ` Did you mean ${near}?` : ""}`, "sri actions lists them.");
			}
			const reason = notForAgents[info.type];
			if (reason !== void 0) throw new Fail(`${info.type} is not an agent's to run. ${reason}`);
			const rest = words.slice(1);
			let wait = 0;
			const at = rest.findIndex((word) => word === "--wait" || word.startsWith("--wait="));
			if (at !== -1 && !info.fields.some((field) => field.name === "wait")) {
				const inline = rest[at].split("=")[1];
				wait = seconds(inline ?? rest[at + 1], 0);
				rest.splice(at, inline === void 0 ? 2 : 1);
			}
			const typed = typedAction(info, rest, readFile);
			if ("by" in typed) throw new Fail("\"by\" is not yours to say: the tool writes the person's name and that the change was made through you.");
			const library = await sync();
			const things = indexOf(library);
			const action = withIds(typed, info.form, meant(library, things, info.type));
			const about = typeof action.id === "string" ? things.get(action.id) : void 0;
			const me = library.people.find((each) => each.id === library.me);
			for (const field of info.fields) {
				if (field.name in action) continue;
				if (field.name === "organiser" && (info.type === "plan-attach" || info.type === "plan-link")) action.organiser = me === void 0 || action.mine !== true ? "someone else" : me.google === "" ? me.name : me.google;
				else if (field.name === "by" && me) action.by = throughAgent(me.name, session.agent ?? "");
				else if (field.required && about && field.name in about.raw) action[field.name] = about.raw[field.name];
				else if (field.required && field.name === "projectId" && about?.in?.kind === "project") action.projectId = about.in.id;
				else if (field.required && !info.fields.some((one) => one.name === "id")) {
					const blank = blankOf(field.form);
					if (blank !== void 0) action[field.name] = blank.value;
				}
			}
			await perform(checked(action), wait);
		},
		async changes(words) {
			parse(words, {});
			const library = await sync();
			const view = Object.fromEntries(sections.map((key) => [key, library[key]]));
			const noted = kept("noted.json");
			keep("noted.json", view);
			if (!noted) {
				say("Noted how things stand now. From here on, sri changes says what others changed since you last asked.");
				result = {
					changes: [],
					first: true
				};
				return;
			}
			const changed = differences(noted, view, namer(indexOf(library)), "");
			for (const line of changed) say(line);
			if (changed.length === 0) say("Nothing changed since you last asked.");
			result = { changes: changed };
		},
		async log(words) {
			parse(words, {});
			const entries = log();
			for (const [at, entry] of entries.entries()) {
				say(`${at + 1}  ${entry.at.slice(0, 16).replace("T", " ")}  ${entry.type}${entry.removed.length > 0 ? entry.restored ? "  (put back since)" : "  (sri restore puts back what it removed)" : ""}`);
				for (const line of entry.said.slice(0, 40)) say(`    ${line}`);
				if (entry.said.length > 40) say(`    ... and ${entry.said.length - 40} more lines (sri log --json)`);
			}
			if (entries.length === 0) say("You have changed nothing yet.");
			result = { log: entries };
		},
		async restore(words) {
			const entries = log();
			const entry = entries[Number(words[0]) - 1];
			if (!entry || entry.removed.length === 0) throw new Fail(entry ? "That change removed nothing." : "Say which change, by its number in sri log: sri restore N");
			const before = await sync();
			sent = 0;
			let back = 0;
			const restored = store.change((draft) => {
				for (const removed of entry.removed) {
					const thing = removed.thing;
					if (removed.in === "tasks") {
						const project = draft.projects.find((each) => each.id === removed.of);
						if (project && project.tasks.every((each) => each.id !== thing.id)) {
							project.tasks.push(thing);
							back++;
						}
					} else {
						const list = draft[removed.in];
						if (list && list.every((each) => each.id !== thing.id)) {
							list.push(thing);
							back++;
						}
					}
				}
				for (const one of entry.around ?? []) {
					const list = draft[one.in];
					const at = list?.findIndex((each) => each.id === one.before.id) ?? -1;
					if (list && at !== -1) list[at] = merge3(one.after, list[at], one.before);
				}
			});
			await sync(touched(before, restored));
			const view = (library) => Object.fromEntries(sections.map((key) => [key, library[key]]));
			const changed = differences(view(before), view(restored), namer(indexOf(restored)));
			say(changed.length === 0 ? "It is there already." : `Put back what change ${words[0]} removed:`);
			for (const line of changed) say(line);
			if (changed.length > 0) {
				keep("log.json", [...entries.map((each) => each === entry ? {
					...each,
					restored: true
				} : each), {
					at: now().toISOString(),
					type: `restore ${words[0]}`,
					action: null,
					said: changed,
					removed: []
				}].slice(-300));
				const noted = kept("noted.json");
				if (noted) keep("noted.json", merge3(view(before), noted, view(restored)));
			}
			result = {
				restored: back,
				changed
			};
		},
		async meeting(words) {
			const verb = words[0];
			const rest = words.slice(1);
			const start = (plan) => planTimes(plan)?.start;
			switch (verb) {
				case "waiting": {
					const { args, opts } = parse(rest, {
						unowned: "flag",
						all: "flag"
					});
					const library = await sync();
					const within = args[0] === void 0 ? void 0 : one(library, args[0], "project").id;
					const took = library.plans.filter((plan) => (within === void 0 || plan.projectId === within) && (plan.held || (start(plan)?.getTime() ?? Infinity) <= now().getTime()) && (plan.follow === null || opts.all !== void 0));
					const rows = took.filter((plan) => plan.ownerId === null ? opts.unowned !== void 0 : plan.ownerId === library.me).toSorted((a, b) => (start(a)?.toISOString() ?? `${a.date ?? "9999"}`).localeCompare(start(b)?.toISOString() ?? `${b.date ?? "9999"}`));
					const nobodys = opts.unowned === void 0 ? took.filter((plan) => plan.ownerId === null).length : 0;
					const meetings = rows.map((plan) => {
						const { at, of } = seriesNeighbours(library, plan);
						return {
							id: plan.id,
							title: plan.title,
							project: library.projects.find((each) => each.id === plan.projectId)?.title ?? "",
							type: plan.type,
							date: plan.date,
							time: plan.time,
							zone: plan.zone,
							start: start(plan)?.toISOString() ?? null,
							held: plan.held,
							series: of > 1 ? {
								at,
								of
							} : null,
							meet: plan.event?.meet ?? "",
							eventUrl: plan.event?.url ?? "",
							cards: plan.follow?.cards.length ?? 0
						};
					});
					for (const meeting of meetings) {
						say(`${short(meeting.id)}  ${meeting.date ?? "no day"} ${meeting.time ?? ""}  ${meeting.title}  (${meeting.project})`);
						if (meeting.meet !== "") say(`    Meet: ${meeting.meet}`);
						if (meeting.eventUrl !== "") say(`    Its event in the calendar: ${meeting.eventUrl}`);
					}
					if (meetings.length === 0) say("No meeting waits for its follow-up.");
					if (nobodys > 0) say(`(${plural(nobodys, "meeting that took place is", "meetings that took place are")} nobody's: --unowned lists them too.)`);
					result = {
						meetings,
						unowned: nobodys
					};
					return;
				}
				case "context": {
					const library = await sync();
					const plan = planOf(library, rest.filter((word) => !word.startsWith("--")).join(" "));
					const { notes: _, version: __, ...request } = followRequest(library, plan, "", toDay(now()));
					const { at, of } = seriesNeighbours(library, plan);
					const context = {
						id: plan.id,
						type: plan.type,
						held: plan.held,
						series: of > 1 ? {
							at,
							of
						} : null,
						...request,
						commitments: request.commitments.filter((each) => each.fromLast),
						open: request.commitments.filter((each) => !each.fromLast),
						charter: sprintCharter(library, plan)?.charter ?? null,
						memo: plan.memo,
						summary: plan.summary,
						decisions: plan.decisions,
						meet: plan.event?.meet ?? "",
						eventUrl: plan.event?.url ?? "",
						cards: plan.follow?.cards ?? []
					};
					for (const line of lines(context, namer(indexOf(library)))) say(line);
					say("");
					say("The meeting as it is posted:");
					say(planMarkdown(library, plan));
					result = context;
					return;
				}
				case "propose": {
					const { args, opts } = parse(rest, {
						replace: "flag",
						"not-held": "flag",
						form: "flag",
						check: "flag"
					});
					if (opts.form) {
						const form = toJSONSchema(followProposalSchema, {
							io: "input",
							unrepresentable: "any"
						});
						say(JSON.stringify(form, null, 2));
						result = form;
						return;
					}
					const manual = "sri help follow-up says what goes in the file.";
					if (args[1] === void 0 || args.length > 2) throw new Fail("Say which file holds the proposals: sri meeting propose MEETING FILE (\"-\" for standard input).", manual);
					const library = await sync();
					const plan = planOf(library, args[0]);
					const things = indexOf(library);
					let input;
					try {
						input = JSON.parse(readFile(args[1]));
					} catch (error) {
						throw new Fail(`${args[1] === "-" ? "What came on standard input" : args[1]} is not JSON: ${error instanceof Error ? error.message : ""}. Nothing was put on the meeting.`, manual);
					}
					const file = strictObject({
						from: string().trim().min(1).max(300),
						cards: array(record(string(), unknown())).min(1).max(80)
					}).safeParse(input);
					if (!file.success) throw new Fail("The file is {\"from\": \"what was read\", \"cards\": [ ... ]}, with \"from\" saying what you read and at least one card. Nothing was put on the meeting.", manual);
					const wrong = [];
					const nameable = followRequest(library, plan, "", toDay(now())).people;
					const proposals = file.data.cards.map((card, index) => {
						const id = (word, kind) => {
							try {
								return typeof word === "string" && !isUuid(word) ? pick(things, word, [kind], kindWord(kind)).id : word;
							} catch (error) {
								wrong.push(`  card ${index + 1} (${String(card.kind)}): ${error instanceof Error ? error.message : ""}`);
								return word;
							}
						};
						const said = {
							...card,
							..."question" in card && { question: id(card.question, "question") },
							..."step" in card && { step: id(card.step, "task") },
							...Array.isArray(card.questions) && { questions: card.questions.map((each) => id(each, "question")) },
							...card.owner === "me" && { owner: library.people.find((each) => each.id === library.me)?.name ?? "" }
						};
						const read = followProposalSchema.safeParse(said);
						const at = `  card ${index + 1} (${String(card.kind)})`;
						if (read.success) {
							const taken = read.data;
							const plain = (value) => JSON.stringify(typeof value === "string" ? value.trim() : value);
							for (const [key, value] of Object.entries(said)) if (!(key in taken)) wrong.push(`${at}: it has no ${quote(key)}`);
							else if (plain(taken[key]) !== plain(value)) wrong.push(`${at}: ${key}: ${brief(JSON.stringify(value), 60)} is not something it takes there (sri meeting propose --form)`);
							else if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && (/* @__PURE__ */ new Date(`${value}T00:00:00Z`)).toISOString().slice(0, 10) !== value) wrong.push(`${at}: ${key}: there is no day ${value}`);
							const names = [...typeof taken.owner === "string" ? [taken.owner] : [], ...Array.isArray(taken.people) ? taken.people.map((each) => each.name) : []];
							for (const name of names) if (name !== "" && !nameable.some((each) => each.toLowerCase() === name.trim().toLowerCase())) wrong.push(`${at}: ${quote(name)} is not one of the people who can be named: ${nameable.join(", ")}`);
						} else wrong.push(...read.error.issues.map((issue) => `${at}: ${issue.path.join(".")}${issue.path.length > 0 ? ": " : ""}${issue.message}`));
						return said;
					});
					const cards = wrong.length === 0 ? followCards(library, plan, proposals, () => crypto$1.randomUUID()) : [];
					if (wrong.length === 0 && cards.length < proposals.length) wrong.push(`  the app keeps only ${cards.length} of the ${plural(proposals.length, "card")}: one names a topic or a to-do that is not this meeting's project's (an outcome's topic has to be on its agenda), or is said twice.`);
					if (wrong.length > 0) throw new Fail("Nothing was put on the meeting:", [...wrong, manual]);
					if (opts.check) {
						say(`The file is in order: ${plural(cards.length, "card")}. Nothing was put on the meeting (--check).`);
						for (const [at, card] of cards.entries()) {
							say(`card ${at + 1}:`);
							for (const line of lines(card, namer(things), false, "  ")) say(line);
						}
						result = {
							meeting: plan.id,
							checked: true,
							cards
						};
						return;
					}
					const open = (plan.follow?.cards ?? []).filter((card) => card.state === "proposed").length;
					if (open > 0 && !opts.replace) throw new Fail(`The meeting has ${plural(open, "card")} nobody has decided yet, put there by ${plan.follow?.by || "someone"} on ${plan.follow?.draftedAt.slice(0, 10) ?? "an earlier day"}. Nothing was put on the meeting.`, "If a person may be at work on them, leave them. --replace puts yours in their place; cards that were said yes to stay.");
					if (!plan.held && !opts["not-held"]) await perform({
						type: "plan-held",
						id: plan.id,
						held: true
					});
					await perform({
						type: "plan-follow",
						id: plan.id,
						follow: {
							by: session.agent ?? "an agent",
							from: file.data.from,
							cards
						}
					});
					say(`${plural(cards.length, "card")} put on ${quote(plan.title)}. A person says yes or no to each in the app.`);
					result = {
						meeting: plan.id,
						cards
					};
					return;
				}
				case "event": {
					const { args, opts } = parse(rest, { look: "flag" });
					const library = await sync();
					const plan = planOf(library, args.join(" "));
					if (plan.event !== null) {
						say(`${quote(plan.title)} has its event in the calendar: ${plan.event.url}`);
						result = {
							meeting: plan.id,
							event: plan.event
						};
						return;
					}
					const event = eventFor(library, plan);
					say("The event to make of it, in the person's own Google Calendar (so that its Meet transcript lands in their Drive):");
					for (const line of lines(event, namer(indexOf(library)))) say(line);
					if (opts.look) {
						say("");
						say("(Only shown: nothing is noted as owed. Without --look it is.)");
						result = event;
						return;
					}
					say("");
					say(`Until it is linked it is noted on the project as owed, and sri due lists it. If you cannot make it: ${appMakes(library)}.`);
					await perform({
						type: "owe",
						projectId: plan.projectId,
						what: "calendar",
						about: plan.id,
						reason: "an event is made in the person's own calendar, which this tool does not reach",
						via: session.agent ?? ""
					});
					result = event;
					return;
				}
				case "missing-memos": {
					const library = await sync();
					const within = rest[0] === void 0 ? void 0 : one(library, rest[0], "project").id;
					const due = library.plans.filter((plan) => {
						const from = memoDue(plan);
						return (within === void 0 || plan.projectId === within) && !plan.held && plan.memo === null && from !== void 0 && from.getTime() <= now().getTime();
					});
					for (const plan of due) say(`${short(plan.id)}  ${plan.date ?? ""} ${plan.time ?? ""}  ${plan.title}  (${library.projects.find((each) => each.id === plan.projectId)?.title ?? ""})`);
					if (due.length === 0) say("No checkpoint's memo is due and missing.");
					else {
						say("");
						say("A memo is written with: sri act plan-memo --id MEETING --memo JSON (sri actions plan-memo)");
						say("Reminding a project's people of one is the app's alone, of whoever the meeting is (sri help due).");
					}
					result = { meetings: due.map((plan) => ({
						id: plan.id,
						title: plan.title,
						date: plan.date,
						time: plan.time,
						reminded: plan.reminded,
						scheduled: plan.scheduled !== null
					})) };
					return;
				}
				default: throw new Fail(`"sri meeting${verb === void 0 ? "" : ` ${verb}`}" is not a command.`, ["There is: sri meeting waiting | context MEETING | propose MEETING FILE | missing-memos | event MEETING.", "A meeting is read with sri show MEETING and changed with sri act (sri actions lists plan-... for meetings)."]);
			}
		},
		async app(words) {
			const verb = words[0];
			const library = await sync();
			if ((verb === void 0 || verb === "list") && !place(library)?.act) {
				say(`Nothing waits with the person's app: it takes no requests from you. (That takes "Everything in my ${workspaceName}, not only my projects" and "Let them act through this app", under Agents in the app.)`);
				result = {
					requests: [],
					takes: false
				};
				return;
			}
			const where = needPlace(library, true);
			const requests = [...share.seen(where.id)].flatMap(([key, doc]) => {
				const read = agentRequestSchema.safeParse(doc.body);
				return key.startsWith("request/") && read.success ? [{
					id: key.slice(8),
					...read.data
				}] : [];
			});
			if (verb === void 0 || verb === "list") {
				for (const each of requests.toSorted((a, b) => a.askedAt.localeCompare(b.askedAt))) say(`${short(each.id)}  ${each.askedAt.slice(0, 16).replace("T", " ")}  ${each.state.padEnd(7)}  ${each.do}  ${brief(each.about, 60)}`);
				if (requests.length === 0) say("Nothing was asked of the app.");
				result = { requests };
				return;
			}
			if (verb === "show") {
				const found = requests.filter((each) => each.id.startsWith(words[1] ?? " "));
				if (found.length !== 1) throw new Fail("Say which request, by its id: sri app list gives them.");
				for (const line of lines(found[0], namer(indexOf(library)))) say(line);
				result = found[0];
				return;
			}
			const args = {};
			let about;
			let wait = 0;
			const things = indexOf(library);
			for (let at = 1; at < words.length; at++) {
				const word = words[at];
				const value = words[at + 1];
				if (!word.startsWith("--") || value === void 0) throw new Fail(`What the app needs is said as --key value; ${quote(word)} is not that.`, "sri help app lists what can be asked.");
				at++;
				const key = word.slice(2);
				if (key === "about") about = value;
				else if (key === "wait") wait = seconds(value, 0);
				else if ([
					"meeting",
					"project",
					"answer"
				].includes(key) && verb !== "held") args[key] = pick(things, value, [kindSaid(key)], key).id;
				else {
					let read = value;
					if (/^[[{]|^(?:true|false|null|-?\d+(?:\.\d+)?)$/.test(value)) try {
						read = JSON.parse(value);
					} catch {
						read = value;
					}
					args[key] = read;
				}
			}
			if (verb === "held" && typeof args.what === "string" && heldApprovals.has(args.what) && !place(library)?.approve) throw new Fail("Approving a research meeting's shared notes and publishing them are the person's own yes, and they have not said that an agent may give it.", ["You prepare and they decide: tell them the notes wait for their approval, on the meeting's page in the app.", "If they want you to do it for them, they tick \"Let them say yes for me\" in the app, under Agents. sri whoami says how it stands."]);
			if (verb === "calendar" && args.what === "cancel") {
				const plan = library.plans.find((each) => each.id === args.meeting);
				if (plan?.event && plan.event.organiser !== "") throw new Fail(`${quote(plan.title)} is linked to an event that the app did not make (it is ${plan.event.organiser}'s in the calendar). Cancelling it through the app would delete that event and tell everyone invited, so the tool does not ask for it.`, "The person cancels or unlinks it themselves, in the app or in Google Calendar.");
			}
			await askApp(library, {
				do: verb,
				args
			}, about ?? `${verb} ${Object.values(args).map((each) => typeof each === "string" && things.has(each) ? naming(things.get(each)) : brief(JSON.stringify(each), 40)).join(", ")}`.trim(), wait);
		},
		async file(words) {
			const { args, opts } = parse(words.slice(1), { out: "value" });
			const library = await sync();
			const where = place(library);
			switch (words[0]) {
				case void 0:
				case "list": {
					const rows = library.papers;
					if (rows.length === 0 && !where) needPlace(library);
					for (const paper of rows) {
						const within = paperProjects(paper).flatMap((id) => {
							const project = library.projects.find((each) => each.id === id);
							return project ? [quote(project.title)] : [];
						});
						say(`${short(paper.id)}  ${paper.title}${path.extname(paper.fileName)}  ${paper.size} bytes${paper.ofAnswer ? "  (an answer's file)" : ""}${within.length > 0 ? `  shared in ${within.join(", ")}` : ""}`);
					}
					if (rows.length === 0) say("The person has no artifacts.");
					else if (!where) {
						say("");
						say(`These are the artifacts shared in the person's projects. Those in no project you do not see: that takes "Everything in my ${workspaceName}, not only my projects", under Agents in the app.`);
					}
					result = { artifacts: rows };
					return;
				}
				case "get": {
					const found = one(library, args.join(" "), "paper");
					const paper = library.papers.find((each) => each.id === found.id);
					const places = [.../* @__PURE__ */ new Set([...where ? [where.id] : [], ...paperProjects(paper).filter((id) => library.projects.some((each) => each.id === id))])];
					if (places.length === 0) needPlace(library);
					let answer;
					for (const id of places) {
						answer = await ask("GET", `/projects/${id}/files/${paper.id}`);
						if (answer.status === 200 && answer.bytes) break;
					}
					if (answer?.status !== 200 || !answer.bytes) throw new Fail(answer === void 0 || answer.status === 404 ? "Its file is not on the service (yet): an app that has it sends files a few at a time when it is open, and none over the service's limit." : `The file could not be fetched: ${refusal(answer)}.`);
					const file = opts.out ?? `${paper.title.replaceAll(/[^\w.\- ]/g, "_").slice(0, 80)}${path.extname(paper.fileName)}`;
					fs.writeFileSync(file, answer.bytes);
					say(`${file}  (${answer.bytes.length} bytes)`);
					result = {
						id: paper.id,
						file,
						size: answer.bytes.length
					};
					return;
				}
				case "put": {
					if (args[0] === void 0) throw new Fail("Say which file: sri file put FILE");
					let bytes;
					try {
						bytes = fs.readFileSync(args[0]);
					} catch (error) {
						throw new Fail(`Cannot read ${args[0]}: ${error instanceof Error ? error.message : ""}`);
					}
					const id = `upload-${crypto$1.randomUUID()}`;
					const answer = await ask("PUT", `/projects/${needPlace(library).id}/files/${id}`, bytes);
					if (answer.status !== 200) throw new Fail(`The service did not take the file: ${refusal(answer)}.`);
					const name = path.basename(args[0]);
					say(`On the service as ${id} (${bytes.length} bytes). The app takes it in with:`);
					say(`  sri app add-artifact --upload ${id} --fileName ${quote(name)} [--title T] [--project P] [--answer ANSWER]`);
					result = {
						upload: id,
						fileName: name,
						size: bytes.length
					};
					return;
				}
				default: throw new Fail(`"sri file ${words[0]}" is not a command.`, "There is: sri file list | get ARTIFACT [--out FILE] | put FILE");
			}
		},
		async due(words) {
			const { opts } = parse(words, { list: "flag" });
			let library = await sync();
			const due = dueNow(library, now());
			const things = indexOf(library);
			const rows = [];
			for (const one of due) {
				const about = things.get(one.about);
				say(`${effectWords[one.what]}, of ${about ? naming(about) : short(one.about)}: ${one.owed ? `owed since ${one.owed.since.slice(0, 16).replace("T", " ")} UTC${one.owed.reason === "" ? "" : `, because ${one.owed.reason}`}` : "due now"}`);
				if (one.owed) {
					const project = library.projects.find((each) => each.owed.some((owed) => owed.id === one.owed?.id));
					say(`  (If it is not wanted after all: sri act owed-drop --projectId ${short(project?.id ?? "")} --owedId ${short(one.owed.id)})`);
				}
				let outcome;
				let event;
				if (one.what === "calendar") {
					const plan = library.plans.find((each) => each.id === one.about);
					event = eventFor(library, plan);
					say(`  ${event.summary}, ${event.start} to ${event.end}, for ${event.attendees.join(", ") || "nobody else"}.`);
					say(`  Make it in the person's own Google Calendar if you can reach it, and link it: sri meeting event ${short(plan.id)} gives the event whole and the line to link it with.`);
					say(`  Otherwise leave it: ${appMakes(library)}.`);
				} else if (!opts.list) {
					outcome = await settle(one);
					library = store.read();
				}
				rows.push({
					what: one.what,
					about: one.about,
					owed: one.owed ?? null,
					...outcome && {
						done: outcome.done,
						reason: outcome.reason
					},
					...event && { event }
				});
			}
			if (due.length === 0) say("Nothing is due or owed.");
			const reminders = memoReminders(library, now()).map((plan) => ({
				meeting: plan.id,
				title: plan.title,
				project: library.projects.find((each) => each.id === plan.projectId)?.title ?? "",
				date: plan.date,
				time: plan.time,
				scheduled: plan.scheduled?.ids.length ?? 0,
				scheduledFor: plan.scheduled?.at ?? null,
				scheduledByPerson: plan.scheduled !== null && plan.scheduled.by === library.people.find((each) => each.id === library.me)?.zulipId
			}));
			if (reminders.length > 0) {
				say("");
				say("The memo of these checkpoints of the person's is due and not written. Reminding the project's people of it is their app's alone, not yours and not the bot's:");
				for (const one of reminders) say(`  ${short(one.meeting)}  ${one.title}  (${one.project}), ${one.date ?? ""} ${one.time ?? ""}: ${one.scheduled > 0 ? `${plural(one.scheduled, "reminder")} ${one.scheduled === 1 ? "was" : "were"} put in Zulip ahead of time, from ${one.scheduledByPerson ? "the person's own account" : "the account of whoever the meeting was before"}, for ${(one.scheduledFor ?? "").slice(0, 16).replace("T", " ")} UTC: Zulip sends ${one.scheduled === 1 ? "it" : "them"} whether or not an app is open.` : "no reminder waits in Zulip. The person's app sends it when it is next open before the meeting, and only where the project's Zulip channel is private."}`);
				say("  Nothing is posted for these and nothing is noted as owed. Write the memo if you have what it takes (sri act plan-memo --id MEETING --memo JSON), or tell the person.");
			}
			const nobodys = unownedProposals(library, now()).map((plan) => ({
				meeting: plan.id,
				title: plan.title,
				project: library.projects.find((each) => each.id === plan.projectId)?.title ?? "",
				proposals: (plan.follow?.cards ?? []).filter((card) => card.state === "proposed").length,
				from: plan.follow?.from ?? ""
			}));
			if (nobodys.length > 0) {
				say("");
				say("Nobody owns these meetings, so nobody is told that proposals wait on them:");
				for (const one of nobodys) say(`  ${short(one.meeting)}  ${one.title}  (${one.project}): ${plural(one.proposals, "proposal")} nobody has decided`);
				say("  Tell the person. A meeting is made someone's in the app, or with sri act plan-owner --id MEETING --ownerId me; its owner is then the one for whom it is said in the meeting's thread that proposals are ready.");
			}
			result = {
				due: rows,
				reminders,
				unowned: nobodys
			};
		},
		async vote(words) {
			const { args } = parse(words, {});
			const kind = args[0];
			const value = {
				up: 1,
				down: -1,
				none: 0
			}[args[2] ?? ""];
			if (kind !== "topic" && kind !== "message" || value === void 0) throw new Fail("sri vote topic|message MESSAGE up|down|none", "sri help votes says how it goes.");
			const id = messageId(args[1]);
			const answer = await asked("PUT", `/votes/${kind}/${id}`, { value });
			if (answer.status !== 200) throw new Fail(`Not voted: ${refusal(answer)}.`, answer.status === 403 && /agent/.test(refusal(answer)) && /only/.test(refusal(answer)) ? "This overlay service does not let an agent vote yet." : []);
			const now = object({
				score: number(),
				my_vote: number(),
				my_vote_via: string().optional()
			}).parse(answer.body);
			const told = `${value === 0 ? "The person's vote is withdrawn" : `The person's vote is ${value === 1 ? "up" : "down"}, cast through you`}. The ${kind}'s score is now ${now.score}.`;
			say(told);
			keep("log.json", [...log(), {
				at: (/* @__PURE__ */ new Date()).toISOString(),
				type: "vote",
				action: {
					kind,
					id,
					value
				},
				said: [`${kind} ${id}: ${told}`],
				removed: []
			}].slice(-300));
			result = {
				kind,
				id,
				...now
			};
		},
		async votes(words) {
			parse(words, {});
			const answer = object({ votes: array(object({
				kind: string(),
				target_id: number(),
				value: number(),
				via: string(),
				updated: number(),
				stream_id: number()
			})) }).parse(await call("GET", "/votes/agents"));
			for (const one of answer.votes) say(`${one.kind} ${one.target_id}  ${one.value > 0 ? "up" : "down"}  through ${one.via}  ${(/* @__PURE__ */ new Date(one.updated * 1e3)).toISOString().slice(0, 16).replace("T", " ")} UTC  (channel ${one.stream_id})`);
			if (answer.votes.length === 0) say("No vote of the person's stands that an agent cast.");
			result = answer;
		},
		async posts(words) {
			const { args } = parse(words, {});
			const library = await sync();
			const found = one(library, args.join(" "), "project");
			const answer = object({ posts: array(record(string(), unknown())) }).parse(await call("GET", `/projects/${found.id}/posts`));
			for (const post of answer.posts) say(`${String(post.id)}  ${String(post.state)}  ${(/* @__PURE__ */ new Date(Number(post.created) * 1e3)).toISOString().slice(0, 16).replace("T", " ")} UTC  through ${String(post.via)}  ${post.stream_id === null || post.stream_id === void 0 ? `direct, to ${Array.isArray(post.user_ids) ? post.user_ids.map((id) => library.people.find((each) => each.zulipId === id)?.name ?? `Zulip user ${String(id)}`).join(", ") : "nobody"}` : `channel ${String(post.stream_id)}, topic ${quote(post.topic)}`}`);
			if (answer.posts.length === 0) say("The bot has posted nothing for the person in this project.");
			result = answer;
		},
		async scores(words) {
			const { opts } = parse(words, {
				topics: "value",
				messages: "value"
			});
			const ids = (said) => (said ?? "").split(",").filter((one) => one.trim() !== "").map((one) => messageId(one.trim()));
			const body = {
				topics: ids(opts.topics),
				messages: ids(opts.messages)
			};
			if (body.topics.length + body.messages.length === 0) throw new Fail("Say of what: sri scores --topics MESSAGE,MESSAGE --messages MESSAGE,MESSAGE");
			const answer = object({
				topics: record(string(), record(string(), unknown())),
				messages: record(string(), record(string(), unknown()))
			}).parse(await call("POST", "/scores", body));
			for (const kind of ["topics", "messages"]) for (const [id, one] of Object.entries(answer[kind])) say(`${kind === "topics" ? "topic" : "message"} ${id}: score ${String(one.score)}, the person's vote ${one.my_vote === 1 ? "up" : one.my_vote === -1 ? "down" : "none"}${one.my_vote_via ? ` (cast through ${String(one.my_vote_via)})` : ""}`);
			result = answer;
		},
		async top(words) {
			const { opts } = parse(words, {
				kind: "value",
				stream: "value",
				days: "value",
				limit: "value",
				bots: "flag"
			});
			const query = new URLSearchParams({
				kind: opts.kind ?? "topic",
				...opts.stream !== void 0 && { stream_id: opts.stream },
				...opts.days !== void 0 && { since: String(now().getTime() / 1e3 - Number(opts.days) * 86400) },
				...opts.limit !== void 0 && { limit: opts.limit },
				...opts.bots !== void 0 && { include_bots: "true" }
			});
			const answer = object({
				kind: string(),
				targets: array(object({
					target_id: number(),
					stream_id: number(),
					score: number()
				}))
			}).parse(await call("GET", `/top?${query.toString()}`));
			for (const one of answer.targets) say(`${answer.kind} ${one.target_id}  score ${one.score}  (channel ${one.stream_id})`);
			if (answer.targets.length === 0) say("Nothing has a score above zero there.");
			result = answer;
		},
		async held(words) {
			const { args, opts } = parse(words, { transcript: "flag" });
			const library = await sync();
			const where = needPlace(library);
			const docs = [...share.seen(where.id)];
			const meetings = docs.filter(([key]) => key.startsWith("held/")).map(([, doc]) => doc.body);
			if (args[0] === void 0) {
				for (const meeting of meetings) say(`${String(meeting.meeting)}  ${String(meeting.start).slice(0, 16)}  ${String(meeting.title)}`);
				if (meetings.length === 0) say("No meetings with notes are kept on the person's computer.");
				result = { meetings };
				return;
			}
			const wanted = args.join(" ").toLowerCase();
			const found = meetings.filter((meeting) => String(meeting.meeting).toLowerCase().startsWith(wanted) || String(meeting.title).toLowerCase().includes(wanted));
			if (found.length !== 1) throw new Fail(found.length === 0 ? `No held meeting ${quote(args.join(" "))}.` : `${quote(args.join(" "))} is more than one held meeting: say it by its id.`, "sri held lists them.");
			const meeting = found[0];
			const said = docs.filter(([key, doc]) => key.startsWith("transcript/") && doc.body.meeting === meeting.meeting).toSorted(([, a], [, b]) => Number(a.body.part) - Number(b.body.part)).map(([, doc]) => String(doc.body.text)).join("");
			if (opts.transcript) say(said === "" ? "(nothing of what was said is kept)" : said);
			else for (const line of lines(meeting, () => void 0)) say(line);
			result = {
				...meeting,
				...opts.transcript && { transcript: said }
			};
		}
	};
	let code = 0;
	const errors = [];
	try {
		const words = argv.filter((word, at) => {
			if (word === "--json" && !(argv.includes("act") && argv[at + 1]?.trimStart().startsWith("{"))) {
				json = true;
				return false;
			}
			return true;
		});
		let name = words.shift() ?? "help";
		if (name === "--help" || name === "-h") name = "help";
		if (words.includes("--help") || words.includes("-h")) {
			words.splice(0, words.length, ...name === "act" || name === "actions" ? ["act"] : name === "meeting" ? ["follow-up"] : [
				"file",
				"held",
				"app"
			].includes(name) ? ["app"] : [
				"vote",
				"votes",
				"scores",
				"top"
			].includes(name) ? ["votes"] : name in details ? [name] : []);
			name = "help";
		}
		const command = commands[name];
		if (!command) {
			const near = nearest(name, Object.keys(commands));
			throw new Fail(`"sri ${name}" is not a command.${near ? ` Did you mean "sri ${near}"?` : ""}`, actionNamed(name) ? `${name} is an action: sri act ${name} --field value ...` : "sri help gives the manual.");
		}
		await command(words);
	} catch (error) {
		if (!(error instanceof Fail)) throw error;
		code = 1;
		errors.push(`sri: ${error.message}`, ...error.hints);
		if (json) result = {
			error: error.message,
			hints: error.hints.filter(Boolean)
		};
	}
	const printed = json && result !== void 0 ? JSON.stringify(result, null, 2) : out.join("\n");
	const beside = [...notes.map((note) => `sri: note: ${note}`), ...errors];
	return {
		code,
		stdout: printed === "" ? "" : `${printed}\n`,
		stderr: beside.length === 0 ? "" : `${beside.join("\n")}\n`
	};
}
var libraryForm = () => toJSONSchema(sriLibrarySchema, {
	io: "output",
	unrepresentable: "any"
});
if (process.argv[1] && fs.existsSync(process.argv[1]) && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) try {
	const done = await run(process.argv.slice(2));
	process.stdout.write(done.stdout);
	process.stderr.write(done.stderr);
	process.exitCode = done.code;
} catch (error) {
	process.stderr.write(`sri: something went wrong in the tool itself: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
	process.exitCode = 70;
}
export { Fail, actions, appDoes, libraryForm, notForAgents, run, transport };
