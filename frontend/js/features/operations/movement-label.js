const labels = {
  '期初': '首次登记库存',
  '盘盈': '清点后补登记',
  '盘亏': '清点后减少库存',
  '状态核实': '更新实物状态',
  '冲销': '撤销库存记录'
}
export const movementLabel = kind => labels[kind] || kind
