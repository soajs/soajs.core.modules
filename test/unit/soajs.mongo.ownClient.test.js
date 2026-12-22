"use strict";
let assert = require('assert');
let helper = require("../helper.js");
let soajsMongo = helper.requireModule('./index.js').mongo;
let meta = helper.requireModule('./soajs.core/meta/index');
let mongodb = require('mongodb');

const PORT = "27017";

describe("testing the client of a config with no cache location", function () {
	let realConnect = mongodb.MongoClient.connect;
	let connects = 0;
	let closes = 0;

	before(function () {
		mongodb.MongoClient.connect = async function () {
			connects++;
			let client = await realConnect.apply(this, arguments);
			let realClose = client.close.bind(client);
			client.close = function () {
				closes++;
				return realClose.apply(null, arguments);
			};
			return client;
		};
	});
	after(function () {
		mongodb.MongoClient.connect = realConnect;
	});
	beforeEach(function () {
		connects = 0;
		closes = 0;
	});

	let config = (name, port) => ({
		"name": name,
		"prefix": "soajs_test_",
		"servers": [{"host": "127.0.0.1", "port": port || PORT}],
		"URLParam": {}
	});
	// many operations at once, each its own insertOne then find
	let many = (mongo, n) => {
		let ops = [];
		for (let i = 0; i < n; i++) {
			ops.push(mongo.insertOne("ownClient", {"i": i}).then(() => mongo.find("ownClient", {"i": i})));
		}
		return Promise.all(ops);
	};

	it("concurrent operations on one instance keep one client", async function () {
		let mongo = new soajsMongo(config("own_client"));
		await mongo.dropCollection("ownClient").catch(() => null);
		connects = 0;
		closes = 0;
		await many(mongo, 50);
		await many(mongo, 50);
		assert.strictEqual(connects, 0, "the client of dropCollection is reused");
		assert.strictEqual(closes, 0);
		let count = await mongo.countDocuments("ownClient", {});
		assert.strictEqual(count, 100);
		await mongo.closeDb();
	});

	it("a first call made of concurrent operations connects once", async function () {
		let mongo = new soajsMongo(config("own_client"));
		await many(mongo, 30);
		assert.strictEqual(connects, 1);
		assert.strictEqual(closes, 0);
		await mongo.closeDb();
	});

	it("changed servers on the same instance reconnect", async function () {
		let mongo = new soajsMongo(config("own_client"));
		await mongo.findOne("ownClient", {});
		assert.strictEqual(connects, 1);
		let first = mongo.client;
		mongo.config.servers = [{"host": "localhost", "port": PORT}];
		await mongo.findOne("ownClient", {});
		assert.strictEqual(connects, 2);
		assert.strictEqual(closes, 1);
		assert.notStrictEqual(mongo.client, first);
		await mongo.findOne("ownClient", {});
		assert.strictEqual(connects, 2);
		await mongo.closeDb();
	});

	it("tenant dbs of a metaDB entry with no cluster: each keeps its own db and client", async function () {
		let metaDB = {
			"urac": {
				"name": "#TENANT_NAME#_own_client",
				"prefix": "soajs_test_",
				"servers": [{"host": "127.0.0.1", "port": PORT}],
				"URLParam": {}
			}
		};
		let a = new soajsMongo(meta.tenantDB(metaDB, "urac", "TNTA"));
		let b = new soajsMongo(meta.tenantDB(metaDB, "urac", "TNTB"));
		await a.dropCollection("ownClient").catch(() => null);
		await b.dropCollection("ownClient").catch(() => null);
		connects = 0;
		closes = 0;
		await Promise.all([many(a, 30), many(b, 20)]);
		assert.strictEqual(connects, 0);
		assert.strictEqual(closes, 0);
		assert.notStrictEqual(a.client, b.client);
		assert.strictEqual(a.db.databaseName, "soajs_test_TNTA_own_client");
		assert.strictEqual(b.db.databaseName, "soajs_test_TNTB_own_client");
		assert.strictEqual(await a.countDocuments("ownClient", {}), 30);
		assert.strictEqual(await b.countDocuments("ownClient", {}), 20);
		await a.closeDb();
		await b.closeDb();
	});

	it("a config with no URLParam connects, with or without extraParam", async function () {
		let plain = config("own_client");
		delete plain.URLParam;
		let mongo = new soajsMongo(plain);
		await mongo.insertOne("ownClient", {"plain": true});
		assert.strictEqual(await mongo.countDocuments("ownClient", {"plain": true}) > 0, true);
		assert.deepStrictEqual(plain.URLParam, {});
		await mongo.closeDb();

		let extra = config("own_client");
		delete extra.URLParam;
		extra.extraParam = {"db": {"maxPoolSize": 4, "retryWrites": true}};
		let mongo2 = new soajsMongo(extra);
		await mongo2.findOne("ownClient", {});
		assert.deepStrictEqual(extra.URLParam, {"retryWrites": true});
		await mongo2.closeDb();

		let nulled = Object.assign(config("own_client"), {"URLParam": null});
		let mongo3 = new soajsMongo(nulled);
		await mongo3.findOne("ownClient", {});
		await mongo3.closeDb();
	});

	it("registry configs still share the cache: env with l1 and l2, env with cluster", async function () {
		let timeLoaded = new Date().getTime();
		let located = (location) => Object.assign(config("own_client_core"), {"registryLocation": Object.assign({"env": "owntest", "timeLoaded": timeLoaded}, location)});
		let a = new soajsMongo(located({"l1": "coreDB", "l2": "own_client_core"}));
		await a.findOne("ownClient", {});
		let b = new soajsMongo(located({"l1": "coreDB", "l2": "own_client_core"}));
		await b.findOne("ownClient", {});
		assert.strictEqual(b.db, a.db, "l1/l2: the cached db");
		assert.strictEqual(connects, 1);

		let c = new soajsMongo(located({"l1": "coreDB", "l2": "own_client_cluster", "cluster": "owntest_cluster"}));
		await c.findOne("ownClient", {});
		let d = new soajsMongo(Object.assign(located({"l1": "metaDB", "l2": "x", "cluster": "owntest_cluster"}), {"name": "own_client_other"}));
		await d.findOne("ownClient", {});
		assert.strictEqual(d.client, c.client, "cluster: the cached client");
		assert.strictEqual(d.db.databaseName, "soajs_test_own_client_other");
		assert.strictEqual(connects, 2);

		// a reload with the same servers keeps the client
		let e = new soajsMongo(Object.assign(located({"l1": "coreDB", "l2": "own_client_core"}), {}));
		e.config.registryLocation.timeLoaded = timeLoaded + 1;
		await e.findOne("ownClient", {});
		assert.strictEqual(connects, 2);
		assert.strictEqual(closes, 0);
	});
});
