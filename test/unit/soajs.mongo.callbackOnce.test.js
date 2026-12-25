"use strict";
let assert = require('assert');
let helper = require("../helper.js");
let soajsMongo = helper.requireModule('./index.js').mongo;
let coreKey = helper.requireModule('./soajs.core/key/index.js');
let coreMail = helper.requireModule('./soajs.core/mail/index.js');

// A method calls the caller's cb once. When the cb throws, the throw is the caller's: it
// propagates (the method's promise rejects with it, or it is thrown), and cb is not called a
// second time with it.
describe("callbacks are called once", function () {
	let port = process.env.SOAJS_TEST_MONGO_PORT || "27017";
	let mongo;
	let boom = new Error("thrown by the caller's callback");

	// call runs method with a cb that throws, and checks cb ran once and the throw propagated
	function call(name, args) {
		let calls = [];
		let cb = function (error, response) {
			calls.push({error, response});
			throw boom;
		};
		return Promise.resolve()
			.then(() => mongo[name].apply(mongo, args.concat([cb])))
			.then(() => assert.fail(name + ": the callback's throw did not propagate"), (e) => {
				assert.strictEqual(e, boom, name + ": " + (e && e.message));
			})
			.then(() => {
				assert.strictEqual(calls.length, 1, name + ": cb called " + calls.length + " times");
				return calls[0];
			});
	}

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
			.then(() => call("insert", ["records", {"n": 6}, false]))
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
			.then(() => call("count", ["records", {}, {}]))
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
			.then(() => call("remove", ["records", {"n": 5}, {}]));
	});

	it("collections and indexes: createIndex, ensureIndex, getCollection, dropCollection", function () {
		return call("createIndex", ["records", {"n": 1}, {}])
			.then(() => call("ensureIndex", ["records", {"k": 1}, {}]))
			.then(() => call("getCollection", ["records", {}]))
			.then(() => call("insertOne", ["other", {"n": 1}, {}, false]))
			.then(() => call("dropCollection", ["other", {}]));
	});

	it("versions: addVersionToRecords, getVersions, clearVersions", function () {
		return mongo.findOne("records", {"n": 1}).then((rec) => call("addVersionToRecords", ["records", rec])
			.then(() => call("getVersions", ["records", rec._id]))
			.then(() => call("clearVersions", ["records", rec._id])));
	});

	it("handles: getMongoDB, getClient", function () {
		return call("getMongoDB", []).then(() => call("getClient", []));
	});

	it("a driver error reaches cb once, and a throw from that cb propagates", function () {
		return call("insertOne", ["records", {"_id": "dup"}, {}, false])
			.then(() => call("insertOne", ["records", {"_id": "dup"}, {}, false]))
			.then((c) => assert.ok(c.error && c.error.code === 11000, "the duplicate key error"))
			.then(() => call("find", ["records", {"$bad": 1}]))
			.then((c) => assert.ok(c.error, "the bad filter error"));
	});

	it("a cb that returns normally is called once", function () {
		let n = 0;
		return mongo.findOne("records", {"n": 1}, () => {
			n++;
		}).then(() => assert.strictEqual(n, 1));
	});

	it("the cursor toArray callback", function () {
		return mongo.getCollection("records", {}).then((coll) => new Promise((resolve) => {
			let calls = 0;
			let listener = (reason) => {
				assert.strictEqual(reason, boom);
				process.removeListener("unhandledRejection", listener);
				setImmediate(() => {
					assert.strictEqual(calls, 1);
					resolve();
				});
			};
			process.prependListener("unhandledRejection", listener);
			coll.aggregate([{"$match": {}}]).toArray(() => {
				calls++;
				throw boom;
			});
		}));
	});

	describe("soajs.core key", function () {
		let config = {"algorithm": "aes256", "password": "made up password"};

		it("generateExternalKey and getInfo call cb once; a throw propagates", function (done) {
			let generated = 0;
			let extKey;
			assert.throws(() => coreKey.generateExternalKey("aa".repeat(16), {"id": "bb".repeat(12)}, {"package": "PROD_PACK"}, config, (error, k) => {
				generated++;
				extKey = k;
				throw boom;
			}), (e) => e === boom);
			assert.strictEqual(generated, 1);
			assert.ok(extKey);
			let read = 0;
			assert.throws(() => coreKey.getInfo(extKey, config, (error, info) => {
				read++;
				assert.ok(!error && info.packageCode === "PROD_PACK");
				throw boom;
			}), (e) => e === boom);
			assert.strictEqual(read, 1);
			let internal = 0;
			assert.throws(() => coreKey.generateInternalKey(() => {
				internal++;
				throw boom;
			}), (e) => e === boom);
			assert.strictEqual(internal, 1);
			done();
		});

		it("a bad key still answers cb once with the error", function (done) {
			let n = 0;
			coreKey.getInfo("not a key", config, (error) => {
				n++;
				assert.ok(error);
			});
			assert.strictEqual(n, 1);
			done();
		});
	});

	describe("soajs.core mail", function () {
		it("calls the callback once when it throws", function () {
			let mailer = new coreMail();
			mailer.transporter = {"sendMail": () => Promise.resolve({"messageId": "made-up"})};
			return new Promise((resolve) => {
				let calls = 0;
				let listener = (reason) => {
					assert.strictEqual(reason, boom);
					process.removeListener("unhandledRejection", listener);
					setImmediate(() => {
						assert.strictEqual(calls, 1);
						resolve();
					});
				};
				process.prependListener("unhandledRejection", listener);
				mailer.send({"from": "a@example.test", "to": "b@example.test", "subject": "s", "text": "t"}, () => {
					calls++;
					throw boom;
				});
			});
		});
	});
});
