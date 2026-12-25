"use strict";
let assert = require('assert');
let helper = require("../helper.js");
let soajsMongo = helper.requireModule('./index.js').mongo;
let coreKey = helper.requireModule('./soajs.core/key/index.js');
let coreMail = helper.requireModule('./soajs.core/mail/index.js');

let coreLogger = helper.requireModule('./soajs.core/logger/index.js');

// A method calls the caller's cb once. When the cb throws, the throw is logged at error, once, with
// the method's name, and goes no further: the method returns normally (its promise resolves), and
// the process sees no unhandledRejection or uncaughtException.
describe("callbacks are called once", function () {
	let port = process.env.SOAJS_TEST_MONGO_PORT || "27017";
	let mongo;
	let marker = "made-up-secret-7f3a";
	let boom = new Error("thrown by the caller's callback, holding " + marker);
	boom.code = "E_MADE_UP";

	// the error lines logged, the process events seen, during the suite
	let logged = [];
	let processEvents = [];
	let realGetLog;
	let realConsoleError;
	let onRejection = (reason) => processEvents.push(["unhandledRejection", reason]);
	let onException = (e) => processEvents.push(["uncaughtException", e]);

	function linesOf(method) {
		return logged.filter((l) => l.indexOf("the callback of " + method + " ") !== -1 || l.indexOf("the callback of " + method + " [") !== -1);
	}

	// settle waits for anything the call left behind (a rejection is reported a tick later)
	function settle() {
		return new Promise((resolve) => setImmediate(() => setImmediate(resolve)));
	}

	// call runs method with a cb that throws, and checks cb ran once, the method returned normally
	// and the throw was logged once with the method's name
	function call(name, args, logName) {
		let calls = [];
		let before = linesOf("soajs.mongo " + (logName || name)).length;
		let cb = function (error, response) {
			calls.push({error, response});
			throw boom;
		};
		return Promise.resolve()
			.then(() => mongo[name].apply(mongo, args.concat([cb])))
			.then(() => settle(), (e) => assert.fail(name + ": rejected with " + (e && e.message)))
			.then(() => {
				assert.strictEqual(calls.length, 1, name + ": cb called " + calls.length + " times");
				let lines = linesOf("soajs.mongo " + (logName || name));
				assert.strictEqual(lines.length - before, 1, name + ": " + (lines.length - before) + " log lines: " + JSON.stringify(logged.slice(-3)));
				return calls[0];
			});
	}

	before(function () {
		realGetLog = coreLogger.getLog;
		coreLogger.getLog = () => ({"error": (line) => logged.push(line)});
		realConsoleError = console.error;
		console.error = (line) => logged.push(line);
		process.on("unhandledRejection", onRejection);
		process.on("uncaughtException", onException);
	});

	after(function () {
		coreLogger.getLog = realGetLog;
		console.error = realConsoleError;
		process.removeListener("unhandledRejection", onRejection);
		process.removeListener("uncaughtException", onException);
	});

	afterEach(function () {
		return settle().then(() => {
			assert.deepStrictEqual(processEvents.map((e) => e[0]), [], "process events");
		});
	});

	before(function () {
		mongo = new soajsMongo({
			"name": "callback_once",
			"prefix": "soajs_test_",
			"servers": [{"host": "127.0.0.1", "port": port}],
			"URLParam": {}
		});
		return mongo.dropDatabase().then(() => mongo.insertMany("records", [{"n": 1, "k": "a"}, {"n": 2, "k": "b"}], {}, false));
	});

	after(function () {
		return mongo.dropDatabase().then(() => mongo.closeDb());
	});

	it("inserts: insert, insertOne, insertMany, save", function () {
		return call("insertOne", ["records", {"n": 3}, {}, false])
			.then((c) => assert.ok(!c.error && c.response))
			.then(() => call("insertOne", ["records", {"n": 4}, {}, true]))
			.then(() => call("insertMany", ["records", [{"n": 5}], {}, false]))
			.then(() => call("insert", ["records", {"n": 6}, false], "insertOne"))
			.then(() => call("save", ["records", {"n": 7}, false]));
	});

	it("updates: update, updateOne (with versioning), updateMany", function () {
		return call("update", ["records", {"n": 1}, {"$set": {"u": 1}}])
			.then(() => call("update", ["records", {"n": 1}, {"$set": {"u": 2}}, {"multi": true}, false]))
			.then(() => call("updateOne", ["records", {"n": 1}, {"$set": {"u": 3}}, {}, false]))
			.then((c) => assert.strictEqual(c.response.nModified, 1))
			.then(() => call("updateOne", ["records", {"n": 1}, {"$set": {"u": 4}}, {}, true]))
			.then(() => call("updateOne", ["records", {"n": 99}, {"$set": {"u": 1}}, {"upsert": true}, true]))
			.then(() => call("updateMany", ["records", {}, {"$set": {"m": 1}}, {}]));
	});

	it("reads: find, findOne, findStream, countDocuments, distinct, distinctStream, aggregate, aggregateStream", function () {
		return call("find", ["records", {"n": 1}])
			.then((c) => assert.strictEqual(c.response.length, 1))
			.then(() => call("findOne", ["records", {"n": 1}]))
			.then(() => call("findStream", ["records", {}]))
			.then(() => call("countDocuments", ["records", {}, {}]))
			.then(() => call("count", ["records", {}, {}], "countDocuments"))
			.then(() => call("distinct", ["records", "k"]))
			.then(() => call("distinctStream", ["records", "k", null, null]))
			.then(() => call("aggregate", ["records", [{"$match": {}}], {}]))
			.then(() => call("aggregateStream", ["records", [{"$match": {}}], {}]));
	});

	it("find and change: findOneAndUpdate, findOneAndDelete", function () {
		return call("findOneAndUpdate", ["records", {"n": 2}, {"$set": {"f": 1}}, {}])
			.then(() => call("findOneAndDelete", ["records", {"n": 2}, {}]));
	});

	it("deletes: deleteOne, deleteMany, remove", function () {
		return call("deleteOne", ["records", {"n": 3}, {}])
			.then(() => call("deleteMany", ["records", {"n": 4}, {}]))
			.then(() => call("remove", ["records", {"n": 5}, {}], "deleteMany"));
	});

	it("collections and indexes: createIndex, ensureIndex, getCollection, dropCollection", function () {
		return call("createIndex", ["records", {"n": 1}, {}])
			.then(() => call("ensureIndex", ["records", {"k": 1}, {}], "createIndex"))
			.then(() => call("getCollection", ["records", {}]))
			.then(() => call("insertOne", ["other", {"n": 1}, {}, false]))
			.then(() => call("dropCollection", ["other", {}]));
	});

	it("versions: addVersionToRecords, getVersions, clearVersions", function () {
		return mongo.findOne("records", {"n": 1}).then((rec) => call("addVersionToRecords", ["records", rec])
			.then(() => call("getVersions", ["records", rec._id], "find"))
			.then(() => call("clearVersions", ["records", rec._id], "deleteMany")));
	});

	it("handles: getMongoDB, getClient", function () {
		return call("getMongoDB", []).then(() => call("getClient", []));
	});

	it("a driver error reaches cb once, and a throw from that cb is logged, not rethrown", function () {
		return call("insertOne", ["records", {"_id": "dup"}, {}, false])
			.then(() => call("insertOne", ["records", {"_id": "dup"}, {}, false]))
			.then((c) => assert.ok(c.error && c.error.code === 11000, "the duplicate key error"))
			.then(() => call("find", ["records", {"$bad": 1}]))
			.then((c) => assert.ok(c.error, "the bad filter error"));
	});

	it("the log line has the method, collection, name, code and frames, never the message", function () {
		return call("findOne", ["records", {"n": 1}]).then(() => {
			let line = linesOf("soajs.mongo findOne").pop();
			assert.ok(line.indexOf("[records]") !== -1, line);
			assert.ok(line.indexOf(" threw Error (code E_MADE_UP)") !== -1, line);
			assert.ok(/: at .+ \| at .+ \| at /.test(line), "three frames: " + line);
			for (let l of logged) {
				assert.ok(l.indexOf(marker) === -1 && l.indexOf("thrown by the caller") === -1, "the message reached the log: " + l);
			}
		});
	});

	it("a multi-line message that looks like stack frames never reaches the log", function () {
		let before = linesOf("soajs.mongo findOne").length;
		let multi = new Error("dup key\n    at " + marker + "@example.com\n    at evil (" + marker + ".js:1:2)");
		return mongo.findOne("records", {"n": 1}, () => {
			throw multi;
		}).then(() => {
			let lines = linesOf("soajs.mongo findOne");
			assert.strictEqual(lines.length, before + 1);
			let line = lines.pop();
			assert.ok(line.indexOf(marker) === -1 && line.indexOf("dup key") === -1, line);
			assert.ok(/: at .+ \| at .+ \| at /.test(line), "three real frames: " + line);
		});
	});

	it("a non-Error throw is logged by its type only", function () {
		let before = linesOf("soajs.mongo findOne").length;
		return mongo.findOne("records", {"n": 1}, () => {
			throw marker;
		}).then(() => {
			let lines = linesOf("soajs.mongo findOne");
			assert.strictEqual(lines.length, before + 1);
			assert.ok(lines.pop().indexOf("threw a thrown string") !== -1);
			assert.ok(logged.every((l) => l.indexOf(marker) === -1));
		});
	});

	it("without a cb, the promise form is unchanged: it resolves, and rejects with a driver error", function () {
		return mongo.findOne("records", {"n": 1}).then((rec) => assert.ok(rec))
			.then(() => mongo.insertOne("records", {"_id": "dup"}, {}, false))
			.then(() => assert.fail("no duplicate key error"), (e) => assert.strictEqual(e.code, 11000));
	});

	it("a cb that returns normally is called once and logs nothing", function () {
		let n = 0;
		let before = logged.length;
		return mongo.findOne("records", {"n": 1}, () => {
			n++;
		}).then(() => {
			assert.strictEqual(n, 1);
			assert.strictEqual(logged.length, before);
		});
	});

	it("the cursor toArray callback", function () {
		return mongo.getCollection("records", {}).then((coll) => new Promise((resolve) => {
			let calls = 0;
			let before = linesOf("soajs.mongo toArray").length;
			coll.aggregate([{"$match": {}}]).toArray(() => {
				calls++;
				setImmediate(() => settle().then(() => {
					assert.strictEqual(calls, 1);
					assert.strictEqual(linesOf("soajs.mongo toArray").length, before + 1);
					resolve();
				}));
				throw boom;
			});
		}));
	});

	describe("soajs.core key", function () {
		let config = {"algorithm": "aes256", "password": "made up password"};

		it("generateExternalKey, getInfo and generateInternalKey call cb once; a throw is logged", function (done) {
			let generated = 0;
			let extKey;
			coreKey.generateExternalKey("aa".repeat(16), {"id": "bb".repeat(12)}, {"package": "PROD_PACK"}, config, (error, k) => {
				generated++;
				extKey = k;
				throw boom;
			});
			assert.strictEqual(generated, 1);
			assert.strictEqual(linesOf("soajs.core key.generateExternalKey").length, 1);
			assert.ok(extKey);
			let read = 0;
			coreKey.getInfo(extKey, config, (error, info) => {
				read++;
				assert.ok(!error && info.packageCode === "PROD_PACK");
				throw boom;
			});
			assert.strictEqual(read, 1);
			assert.strictEqual(linesOf("soajs.core key.getInfo").length, 1);
			let internal = 0;
			coreKey.generateInternalKey(() => {
				internal++;
				throw boom;
			});
			assert.strictEqual(internal, 1);
			assert.strictEqual(linesOf("soajs.core key.generateInternalKey").length, 1);
			done();
		});

		it("a bad key answers cb once with the error; a throw from that cb is logged, not a second cb", function (done) {
			let n = 0;
			coreKey.getInfo("not a key", config, (error) => {
				n++;
				assert.ok(error);
			});
			assert.strictEqual(n, 1);
			let m = 0;
			let before = linesOf("soajs.core key.getInfo").length;
			coreKey.getInfo("aa".repeat(60), config, () => {
				m++;
				throw boom;
			});
			assert.strictEqual(m, 1);
			assert.strictEqual(linesOf("soajs.core key.getInfo").length, before + 1);
			done();
		});
	});

	describe("soajs.core mail", function () {
		it("calls the callback once when it throws, and logs it", function () {
			let mailer = new coreMail();
			mailer.transporter = {"sendMail": () => Promise.resolve({"messageId": "made-up"})};
			let calls = 0;
			return new Promise((resolve) => {
				mailer.send({"from": "a@example.test", "to": "b@example.test", "subject": "s", "text": "t"}, () => {
					calls++;
					resolve();
					throw boom;
				});
			}).then(() => settle()).then(() => {
				assert.strictEqual(calls, 1);
				assert.strictEqual(linesOf("soajs.core mail.send").length, 1);
			});
		});
	});
});
