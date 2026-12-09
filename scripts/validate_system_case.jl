using JSON3
using EnergyDispatch

function usage()
    return "Usage: julia --project=. scripts/validate_system_case.jl SYSTEM_CASE_PATH [--allow-deferred-inflows]"
end

function parse_cli_args(args::Vector{String})::String
    if !(length(args) == 1 || (length(args) == 2 && args[2] == "--allow-deferred-inflows")) || startswith(args[1], "--")
        throw(ArgumentError("SYSTEM_CASE_PATH is required. $(usage())"))
    end

    return args[1]
end

function system_validation_success_payload(data::EnergyDispatch.SystemOptimizationData)
    return Dict{String,Any}(
        "status" => "ok",
        "case_name" => data.case_name,
        "schema_version" => data.schema_version,
        "bus_id" => data.bus_id,
        "period_count" => length(data.timestamp),
        "component_rule_versions" => [EnergyDispatch.COMPONENT_RULE_VERSION, EnergyDispatch.HYDRAULIC_RULE_VERSION,
                                      EnergyDispatch.TEMPORAL_RULE_VERSION, EnergyDispatch.BUDGET_RULE_VERSION],
        "component_rule_adapters" => [EnergyDispatch.SIMPLE_HYDRO_RULE_ADAPTER, EnergyDispatch.BATTERY_RULE_ADAPTER, EnergyDispatch.ELECTRIC_RULE_ADAPTER],
        "asset_counts" => Dict{String,Any}(
            "battery" => length(data.batteries),
            "renewable" => length(data.renewables),
            "grid" => length(data.grids),
            "load" => length(data.loads),
            "hydro" => length(data.hydros),
        ),
    )
end

function main(args::Vector{String})::Int
    try
        system_case_path = parse_cli_args(args)
        document = JSON3.read(read(system_case_path, String), Dict{String,Any})
        schema_version = string(get(document, "schema_version", ""))
        if schema_version == "bess_system_dispatch.v3"
            JSON3.write(stdout, EnergyDispatch.validate_hydraulic_v3_system_case_document(
                document; allow_deferred_inflows = length(args) == 2))
            println()
            return 0
        end
        system_case = EnergyDispatch.load_system_case(system_case_path)
        optimization_data = EnergyDispatch.normalize_system_case(system_case)

        JSON3.write(stdout, system_validation_success_payload(optimization_data))
        println()
        return 0
    catch error
        JSON3.write(stderr, Dict{String,Any}(
            "status" => "error",
            "message" => sprint(showerror, error),
        ))
        println(stderr)
        return 1
    end
end

exit(main(ARGS))
