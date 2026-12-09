/** Indian financial year (1 Apr – 31 Mar) helpers. */
function fyStartYearFor(date = new Date()) {
  return date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
}

function buildFinancialYear(startYear) {
  const y = Number(startYear);
  const endShort = String((y + 1) % 100).padStart(2, '0');
  return {
    label: `FY ${y}-${endShort}`,
    startDate: `${y}-04-01`,
    endDate: `${y + 1}-03-31`,
  };
}

module.exports = { fyStartYearFor, buildFinancialYear };
