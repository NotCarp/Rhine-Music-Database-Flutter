# 只为能在运行时探测设备的测试声明 REQUIRES。探测成功后的断言失败必须返回非 77。
function(rhine_add_test name)
    cmake_parse_arguments(PARSE_ARGV 1 test "" "REQUIRES" "COMMAND")
    if(test_UNPARSED_ARGUMENTS OR test_KEYWORDS_MISSING_VALUES OR NOT test_COMMAND)
        message(FATAL_ERROR "Invalid test registration: ${name}")
    endif()
    add_test(NAME ${name} COMMAND ${test_COMMAND})
    if(test_REQUIRES)
        set_tests_properties(${name} PROPERTIES LABELS "requires:${test_REQUIRES}"
                             SKIP_RETURN_CODE 77 RUN_SERIAL TRUE)
    endif()
endfunction()
