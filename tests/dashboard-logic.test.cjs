const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');
const { getAreaCode, buildAnnualSummary } = require('../dashboard-logic.js');

const summarize = (dataStore, dbStore, summaryYear = 2026, annualTags = {}) =>
    buildAnnualSummary({ dataStore, dbStore, summaryYear, annualTags, getVendorMetadata: () => null });

test('annual %Act includes January and December plans without delivery rows', () => {
    const [row] = summarize(
        { supplier: { '2026-2': [{ vendorCode: 'SUP1', days: ['20', 30] }] } },
        { supplier: {
            '2026-1': [{ vendorCode: 'SUP1', planM: '100' }],
            '2026-2': [{ vendorCode: 'SUP1', planM: 100 }],
            '2026-12': [{ vendorCode: 'SUP1', planM: 50 }],
            '2025-1': [{ vendorCode: 'SUP1', planM: 999 }],
            '2027-1': [{ vendorCode: 'SUP1', planM: 999 }]
        } });
    assert.equal(row.planYear, 250);
    assert.equal(row.total, 50);
    assert.equal(row.pAct, '20.0');
    assert.equal(row.monthly[1], 0);
    assert.equal(row.monthly[2], 50);
    assert.equal(row.monthly[12], 0);
});

test('vendors planned for the year with no deliveries remain visible at 0%Act', () => {
    const [row] = summarize({}, { farmer: {
        '2026-3': [{ vendorCode: 'FAR1', sendor: 'Planned farmer', planM: 80 }]
    } });
    assert.equal(row.vendorCode, 'FAR1');
    assert.equal(row.sendor, 'Planned farmer');
    assert.equal(row.typeShort, 'F');
    assert.equal(row.planYear, 80);
    assert.equal(row.total, 0);
    assert.equal(row.pAct, '0.0');
});

test('multiple delivery rows add actual tonnage without multiplying monthly plans', () => {
    const [row] = summarize(
        { supplier: { '2026-1': [
            { vendorCode: 'SUP1', days: [10, '5'] },
            { vendorCode: 'SUP1', days: [25] }
        ] } },
        { supplier: { '2026-1': [{ vendorCode: 'SUP1', planM: 100 }] } });
    assert.equal(row.planYear, 100);
    assert.equal(row.monthly[1], 40);
    assert.equal(row.total, 40);
    assert.equal(row.pAct, '40.0');
});

test('supplier and farmer plans with the same code are separate and ranked by actual', () => {
    const rows = summarize(
        { supplier: { '2026-1': [{ vendorCode: 'SAME', days: [10] }] },
          farmer: { '2026-1': [{ vendorCode: 'SAME', days: [20] }] } },
        { supplier: { '2026-1': [{ vendorCode: 'SAME', planM: 100 }] },
          farmer: { '2026-1': [{ vendorCode: 'SAME', planM: 50 }] } },
        2026, { 'F-SAME': 'green' });
    assert.equal(rows.length, 2);
    assert.equal(rows[0].typeShort, 'F');
    assert.equal(rows[0].planYear, 50);
    assert.equal(rows[0].pAct, '40.0');
    assert.equal(rows[0].color, 'green');
    assert.equal(rows[1].typeShort, 'V');
    assert.equal(rows[1].planYear, 100);
    assert.equal(rows[1].pAct, '10.0');
});

test('unplanned actuals and invalid or zero plans never produce NaN or Infinity', () => {
    const rows = summarize(
        { supplier: { '2026-1': [{ vendorCode: 'UNPLANNED', days: ['5.5', '', null] }] } },
        { supplier: { '2026-1': [
            { vendorCode: 'ZERO', planM: 0 },
            { vendorCode: 'INVALID', planM: 'invalid' }
        ] } });
    assert.equal(rows[0].total, 5.5);
    rows.forEach(row => {
        assert.equal(row.planYear, 0);
        assert.equal(row.pAct, 0);
    });
    assert.deepEqual(summarize({}, {}), []);
});

test('area code aliases normalize whitespace, TH prefixes, and numeric codes identically', () => {
    for (const alias of ['code', 'รหัส', 'tam_code', 'adm3_pcode', 'ADM3_PCODE']) {
        for (const value of ['901101', ' TH901101 ', ' th901101 ', 901101]) {
            assert.equal(getAreaCode({ [alias]: value }), '901101', `${alias}: ${value}`);
        }
    }
    assert.equal(getAreaCode({ 'รหัสตำบล': ' TH901101 ' }), '901101');
    assert.equal(getAreaCode({ code: '', adm3_pcode: 'TH901101' }), '901101');
    assert.equal(getAreaCode({ adm1_pcode: 'TH90', adm3_pcode: 'TH901101' }), '901101');
    assert.equal(getAreaCode({}), '');
    assert.equal(getAreaCode(null), '');
    assert.equal(getAreaCode({ code: null }), '');
});

// Exercise the real inline import/render callbacks without React, Babel, or CDN access.
const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const extract = (start, end) => {
    const from = html.indexOf(start);
    const to = html.indexOf(end, from);
    assert.ok(from >= 0 && to > from, 'dashboard callback boundaries must exist');
    return html.slice(from, to);
};
const importSource = extract('const handleMultiExcelSync =', 'const runQuickDemo =');
const renderSource = extract('// อัปเดตข้อมูล GeoJSON', '// ฟังก์ชัน Sync Supply');

for (const format of ['json', 'geojson', 'xlsx']) {
    test(`${format} adm3_pcode import joins to polygon styling and popup values`, () => {
        let supplyMapObj = {};
        const records = [{ ADM3_PCODE: ' TH901101 ', total: 550, name: 'Test area' }];
        const content = format === 'geojson'
            ? { type: 'FeatureCollection', features: records.map(properties => ({ properties })) }
            : records;
        class FileReader {
            readAsArrayBuffer() {
                this.onload({ target: { result: new TextEncoder().encode(JSON.stringify(content)).buffer } });
            }
        }
        vm.runInNewContext(`${importSource}\nhandleMultiExcelSync(files);`, {
            getAreaCode, FileReader, TextDecoder,
            files: [{ name: `supply.${format}` }],
            setSupplyMapObj: update => { supplyMapObj = update(supplyMapObj); },
            XLSX: { read: () => ({ SheetNames: ['Supply'], Sheets: { Supply: {} } }),
                utils: { sheet_to_json: () => records } },
            console: { error: (...args) => assert.fail(args.join(' ')) }
        });
        assert.equal(supplyMapObj['901101'].v, 550);
        assert.equal(Object.keys(supplyMapObj).length, 1);

        let options;
        const features = [' TH901101 ', 'th901101', '901101', 901101].map(adm3_pcode => ({
            type: 'Feature', properties: { adm3_pcode, name: 'Test area' },
            geometry: { type: 'Polygon', coordinates: [[[100, 7], [101, 7], [101, 8], [100, 7]]] }
        }));
        vm.runInNewContext(renderSource, {
            view: 'supply_map', geoData: { type: 'FeatureCollection', features }, supplyMapObj,
            getAreaCode, useEffect: effect => effect(),
            leafletMap: { current: { fitBounds() {} } }, geoLayer: { current: null },
            L: { geoJSON: (_data, callbacks) => {
                options = callbacks;
                return { addTo() { return this; }, getBounds: () => ({ isValid: () => true }) };
            } }
        });
        for (const feature of features) {
            assert.equal(options.style(feature).fillColor, '#10B981');
            assert.equal(options.style(feature).fillOpacity, 0.8);
            let popup;
            options.onEachFeature(feature, { bindPopup: value => { popup = value; } });
            assert.match(popup, /รหัส: 901101/);
            assert.match(popup, /ส่งมอบสะสม: 550 ตัน/);
        }
        assert.equal(options.style({ properties: { adm3_pcode: 'TH999999' } }).fillOpacity, 0.2);
    });
}

test('shared logic is loaded in the browser before the Babel app', () => {
    assert.ok(html.indexOf('<script src="./dashboard-logic.js"></script>') <
        html.indexOf('<script type="text/babel">'));
    const source = readFileSync(join(__dirname, '..', 'dashboard-logic.js'), 'utf8');
    const context = vm.createContext({});
    vm.runInContext(source, context);
    assert.equal(vm.runInContext("DashboardLogic.getAreaCode({ adm3_pcode: 'TH901101' })", context), '901101');
});
