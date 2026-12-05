(module
  (func (export "cartons") (param $units i32) (param $perCarton i32) (result i32)
    local.get $units
    i32.const 1
    i32.sub
    local.get $perCarton
    i32.div_u
    i32.const 1
    i32.add))
