"use strict";
let assert = require('assert');
let helper = require("../helper.js");
let mongodb = require('mongodb');

// soajs.mongo wraps AggregationCursor.prototype.toArray to take a callback. Two copies of the
// module in one tree share one hoisted mongodb; each must leave toArray working.
describe("soajs.mongo toArray wrapper", function () {
	let client, collection;
	let proto = mongodb.AggregationCursor.prototype;
	// the file the helper loads (the source, or its instrumented copy under coverage)
	let loaded = helper.requireModule('./soajs.mongo/index.js');
	let modulePath = Object.keys(require.cache).find((k) => require.cache[k].exports === loaded);
	let port = process.env.SOAJS_TEST_MONGO_PORT || "27017";

	// a second evaluation of the module against the same mongodb, as a second copy in the tree
	function loadAgain() {
		delete require.cache[modulePath];
		require(modulePath);
	}

	function check() {
		return new Promise((resolve, reject) => {
			collection.aggregate([{"$sort": {"n": 1}}]).toArray((error, docs) => {
				if (error) {
					return reject(error);
				}
				try {
					assert.deepStrictEqual(docs.map((d) => d.n), [1, 2]);
				} catch (e) {
					return reject(e);
				}
				resolve();
			});
		}).then(() => collection.aggregate([{"$sort": {"n": 1}}]).toArray())
			.then((docs) => assert.deepStrictEqual(docs.map((d) => d.n), [1, 2]));
	}

	before(function () {
		assert.ok(modulePath, "soajs.mongo/index.js is in require.cache");
		client = new mongodb.MongoClient("mongodb://127.0.0.1:" + port);
		collection = client.db("soajs_test_toarray").collection("records");
		return collection.deleteMany({}).then(() => collection.insertMany([{"n": 2}, {"n": 1}]));
	});

	after(function () {
		return client.db("soajs_test_toarray").dropDatabase().then(() => client.close());
	});

	it("works after the module is loaded once", function () {
		return check();
	});

	it("works after the module is loaded twice", function () {
		loadAgain();
		loadAgain();
		return check();
	});

	it("keeps _toArray the driver's own", function () {
		return collection.aggregate([{"$sort": {"n": 1}}])._toArray().then((docs) => assert.strictEqual(docs.length, 2));
	});

	it("works when a copy without the guard loaded first", function () {
		let driverOwn = proto._toArray;
		let saved = {"toArray": proto.toArray};
		try {
			// the prototype as an older copy leaves it: driver's own in _toArray, its wrapper in toArray
			delete proto.__soajsToArrayPatched;
			proto.toArray = function (cb) {
				if (typeof cb === "function") {
					this._toArray().then((a) => cb(null, a), (e) => cb(e, null));
					return;
				}
				return this._toArray();
			};
			loadAgain();
			assert.strictEqual(proto._toArray, driverOwn);
			return check();
		} finally {
			// the guarded wrapper stays; restore it only if the load failed
			if (!Object.prototype.hasOwnProperty.call(proto, "__soajsToArrayPatched")) {
				proto.toArray = saved.toArray;
			}
		}
	});
});
