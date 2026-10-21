'use strict';

// Shared by the browser dashboard and the dependency-free Node regression tests.
const DashboardLogic = (() => {
    const areaCodeKeys = ['code', 'รหัส', 'tam_code', 'adm3_pcode'];

    const getAreaCode = (properties) => {
        const entries = Object.entries(properties || {});
        const normalize = value => String(value ?? '').trim().replace(/^TH/i, '').trim();

        // Prefer known fields before accepting descriptive import column names.
        for (const alias of areaCodeKeys) {
            const entry = entries.find(([key, value]) => key.toLowerCase() === alias && normalize(value));
            if (entry) return normalize(entry[1]);
        }
        const entry = entries.find(([key, value]) =>
            areaCodeKeys.some(alias => key.toLowerCase().includes(alias)) && normalize(value));
        return entry ? normalize(entry[1]) : '';
    };

    const buildAnnualSummary = ({ dataStore, dbStore, annualTags, summaryYear, getVendorMetadata }) => {
        const vendors = new Map();
        ['supplier', 'farmer'].forEach(type => {
            const getVendor = row => {
                const key = `${type}-${row.vendorCode}`;
                if (!vendors.has(key)) {
                    const masterInfo = getVendorMetadata(type, row.vendorCode) || row;
                    vendors.set(key, {
                        ...masterInfo,
                        typeShort: type === 'supplier' ? 'V' : 'F',
                        monthly: Array(13).fill(0),
                        planYear: 0
                    });
                }
                return vendors.get(key);
            };

            for (let month = 1; month <= 12; month++) {
                const monthKey = `${summaryYear}-${month}`;
                // Plans exist independently of delivery rows, including vendors with no deliveries all year.
                (dbStore[type]?.[monthKey] || []).forEach(row => {
                    getVendor(row).planYear += parseFloat(row.planM) || 0;
                });
                (dataStore[type]?.[monthKey] || []).forEach(row => {
                    getVendor(row).monthly[month] += row.days?.reduce(
                        (sum, value) => sum + (parseFloat(value) || 0), 0) || 0;
                });
            }
        });

        return Array.from(vendors.values()).map(row => {
            const total = row.monthly.reduce((sum, value) => sum + value, 0);
            return {
                ...row,
                total,
                color: annualTags[`${row.typeShort}-${row.vendorCode}`] || row.color || 'white',
                pAct: row.planYear > 0 ? ((total / row.planYear) * 100).toFixed(1) : 0
            };
        }).sort((a, b) => b.total - a.total);
    };

    return { getAreaCode, buildAnnualSummary };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = DashboardLogic;
