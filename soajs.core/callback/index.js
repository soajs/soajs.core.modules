"use strict";

/**
 * @license
 * Copyright SOAJS All Rights Reserved.
 *
 * Use of this source code is governed by an Apache license that can be
 * found in the LICENSE file at the root of this repository
 */

// guard(cb, method, collection): the caller's cb, called so that a throw from it never leaves the
// module. The throw is logged at error, once, and the call returns normally: a method's promise
// does not reject and no uncaughtException or unhandledRejection reaches the process.
//
// The log line has the method, the collection, the error's name and code, and the first stack
// frames. Never the error's message, nor the stack's first line, which repeats it: messages carry
// data (a duplicate key's value, ids, input).

const logger = require("../logger/index");

const safe = /^[A-Za-z0-9_.:-]{1,64}$/;
const maxFrames = 3;
// a V8 stack frame: "    at fn (file:line:col)" or "    at file:line:col"
const frame = /^\s+at (?:.+ \(.+:\d+:\d+\)|.+:\d+:\d+)$/;

function describe(e) {
	let out = {"name": "a thrown " + (e === null ? "null" : typeof e), "code": null, "frames": []};
	if (e && typeof e === "object") {
		let name = e.name;
		if (typeof name !== "string" || !safe.test(name)) {
			name = (e.constructor && typeof e.constructor.name === "string" && safe.test(e.constructor.name)) ? e.constructor.name : "an error";
		}
		out.name = name;
		if ((typeof e.code === "string" || typeof e.code === "number") && safe.test(String(e.code))) {
			out.code = String(e.code);
		}
		if (typeof e.stack === "string") {
			// the stack starts with "name: message", over as many lines as the message has: those
			// lines are the message's, whatever they look like, so frames are read after them
			let lines = e.stack.split("\n");
			let i = typeof e.message === "string" ? e.message.split("\n").length : 1;
			for (; i < lines.length && out.frames.length < maxFrames; i++) {
				if (frame.test(lines[i])) {
					out.frames.push(lines[i].trim());
				}
			}
		}
	}
	return out;
}

// logThrow logs a throw from a caller's callback; afterAnswer: a fault after the method answered.
function logThrow(method, collection, e, afterAnswer) {
	let d = describe(e);
	let line = "soajs: " + (afterAnswer ? "" : "the callback of ") + method + (collection && safe.test(collection) ? " [" + collection + "]" : "") +
		(afterAnswer ? " failed after its answer: " : " threw ") + d.name +
		(d.code ? " (code " + d.code + ")" : "") + "; logged, not rethrown" + (d.frames.length ? ": " + d.frames.join(" | ") : "");
	try {
		let log = logger.getLog();
		if (log && typeof log.error === "function") {
			log.error(line);
		} else {
			console.error(line);
		}
	} catch (ignore) {
		// a logger that throws must not bring the throw back
	}
}

function guard(cb, method, collection) {
	if (typeof cb !== "function") {
		return cb;
	}
	return function () {
		try {
			return cb.apply(this, arguments);
		} catch (e) {
			logThrow(method, typeof collection === "string" ? collection : null, e);
			return undefined;
		}
	};
}

module.exports = {"guard": guard, "logThrow": logThrow, "describe": describe};
