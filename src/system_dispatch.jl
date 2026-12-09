using CSV
using DataFrames
using Dates
using HiGHS
using JSON3
using JuMP
using PiecewiseLinearOpt

const SYSTEM_SCHEMA_VERSION = "bess_system_dispatch.v1"
const SYSTEM_SCHEMA_VERSION_V2 = "bess_system_dispatch.v2"
const SYSTEM_SCHEMA_VERSION_V3 = "bess_system_dispatch.v3"
const SYSTEM_SUPPORTED_SCHEMA_VERSIONS = Set([SYSTEM_SCHEMA_VERSION, SYSTEM_SCHEMA_VERSION_V2])
const SYSTEM_BUS_NODE_TYPES = Set(["bus", "pcc"])
const SYSTEM_KNOWN_NODE_TYPES = Set(["bus", "pcc", "battery", "renewable", "grid", "load", "hydro"])
const HYDRAULIC_V3_NODE_TYPES = Set(["reservoir", "junction", "intake", "tailrace", "river_inflow", "other"])
const HYDRAULIC_V3_REACH_TYPES = Set(["river", "canal", "tunnel", "gate", "spillway", "bypass", "tailrace", "other"])
const HM3_PER_M3S_HOUR = 3600.0 / 1_000_000.0

struct SystemNode
    id::String
    type::String
    attributes::Dict{String,Any}
end

struct SystemEdge
    from::String
    to::String
end

struct SystemPeriodData
    timestamp::DateTime
    price_usd_per_mwh::Union{Float64,Nothing}
    import_price_usd_per_mwh::Float64
    export_price_usd_per_mwh::Float64
    uses_separate_prices::Bool
    duration_hours::Float64
    renewable_available_power_mw::Dict{String,Float64}
    load_demand_mw::Dict{String,Float64}
    hydro_inflow_m3s::Dict{String,Float64}
end

struct SystemGraphData
    schema_version::String
    case_name::String
    nodes::Vector{SystemNode}
    edges::Vector{SystemEdge}
    time_series::Vector{SystemPeriodData}
    constraints::Dict{String,Any}
    solver::SolverConfig
    source_path::Union{String,Nothing}
    component_rules::Union{Dict{String,Any},Nothing}
end

SystemGraphData(schema, name, nodes, edges, periods, constraints, solver, path) =
    SystemGraphData(schema, name, nodes, edges, periods, constraints, solver, path, nothing)

struct BatteryAssetParameters
    id::String
    parameters::BESSParameters
    constraints::ConstraintConfig
end

struct RenewableAssetParameters
    id::String
    curtailment_penalty_usd_per_mwh::Float64
end

struct GridAssetParameters
    id::String
    import_power_max_mw::Union{Float64,Nothing}
    export_power_max_mw::Union{Float64,Nothing}
    prevent_simultaneous_grid_import_export::Bool
end

struct LoadAssetParameters
    id::String
end

struct HydroAssetParameters
    id::String
    storage_min_hm3::Float64
    storage_max_hm3::Float64
    initial_storage_hm3::Float64
    terminal_condition::String
    terminal_storage_min_hm3::Union{Float64,Nothing}
    terminal_water_value_usd_per_hm3::Float64
    spill_penalty_usd_per_hm3::Float64
    minimum_release_m3s::Float64
    generation_mode::String
    power_per_flow_mw_per_m3s::Union{Float64,Nothing}
    power_max_mw::Union{Float64,Nothing}
    turbine_flow_min_m3s::Union{Float64,Nothing}
    turbine_flow_max_m3s::Union{Float64,Nothing}
    generation_curve::Vector{Tuple{Float64,Float64}}
    reservoir_curve::Vector{Tuple{Float64,Float64}}
end

struct SystemOptimizationData
    case_name::String
    schema_version::String
    bus_id::String
    batteries::Vector{BatteryAssetParameters}
    renewables::Vector{RenewableAssetParameters}
    grids::Vector{GridAssetParameters}
    loads::Vector{LoadAssetParameters}
    hydros::Vector{HydroAssetParameters}
    timestamp::Vector{DateTime}
    price_usd_per_mwh::Vector{Union{Float64,Nothing}}
    import_price_usd_per_mwh::Vector{Float64}
    export_price_usd_per_mwh::Vector{Float64}
    uses_separate_prices::Vector{Bool}
    duration_hours::Vector{Float64}
    renewable_available_power_mw::Matrix{Float64}
    load_demand_mw::Matrix{Float64}
    hydro_inflow_m3s::Matrix{Float64}
    solver::SolverConfig
    graph::SystemGraphData
end

struct SystemDispatchModel
    model::JuMP.Model
    p_battery_charge_mw::Matrix{JuMP.VariableRef}
    p_battery_discharge_mw::Matrix{JuMP.VariableRef}
    battery_energy_mwh::Matrix{JuMP.VariableRef}
    battery_delta_soc_abs_mwh::Union{Nothing,Matrix{JuMP.VariableRef}}
    is_battery_charging::Union{Nothing,Matrix{JuMP.VariableRef}}
    p_renewable_used_mw::Matrix{JuMP.VariableRef}
    p_renewable_curtailed_mw::Matrix{JuMP.VariableRef}
    p_grid_import_mw::Matrix{JuMP.VariableRef}
    p_grid_export_mw::Matrix{JuMP.VariableRef}
    is_grid_importing::Union{Nothing,Matrix{JuMP.VariableRef}}
    hydro_turbine_flow_m3s::Matrix{JuMP.VariableRef}
    hydro_spill_flow_m3s::Matrix{JuMP.VariableRef}
    hydro_power_mw::Matrix{JuMP.VariableRef}
    hydro_storage_hm3::Matrix{JuMP.VariableRef}
    hydro_reservoir_elevation_masl::Matrix{JuMP.VariableRef}
end

struct SystemDispatchResult
    case_name::String
    solver_name::String
    solver_status::String
    termination_status::String
    primal_status::String
    objective_value_usd::Float64
    p_battery_charge_mw::Matrix{Float64}
    p_battery_discharge_mw::Matrix{Float64}
    battery_energy_mwh::Matrix{Float64}
    battery_delta_soc_abs_mwh::Matrix{Float64}
    p_renewable_used_mw::Matrix{Float64}
    p_renewable_curtailed_mw::Matrix{Float64}
    p_grid_import_mw::Matrix{Float64}
    p_grid_export_mw::Matrix{Float64}
    market_value_usd::Vector{Float64}
    import_cost_usd::Vector{Float64}
    export_revenue_usd::Vector{Float64}
    battery_degradation_cost_usd::Matrix{Float64}
    curtailment_penalty_usd::Matrix{Float64}
    hydro_turbine_flow_m3s::Matrix{Float64}
    hydro_spill_flow_m3s::Matrix{Float64}
    hydro_power_mw::Matrix{Float64}
    hydro_storage_hm3::Matrix{Float64}
    hydro_reservoir_elevation_masl::Matrix{Float64}
    hydro_inflow_volume_hm3::Matrix{Float64}
    hydro_turbine_volume_hm3::Matrix{Float64}
    hydro_spill_volume_hm3::Matrix{Float64}
    hydro_spill_penalty_usd::Matrix{Float64}
    hydro_terminal_water_value_usd::Vector{Float64}
end

struct SystemRunOutput
    case_name::String
    run_timestamp::String
    output_dir::String
    dispatch_path::String
    asset_dispatch_path::String
    summary_path::String
    system_case_resolved_path::String
    model_metadata_path::String
    result::SystemDispatchResult
end

struct NoPrimalSolution <: Exception
    termination_status::String
    primal_status::String
end

Base.showerror(io::IO, error::NoPrimalSolution) = print(io,
    "optimization finished without primal values; termination_status=$(error.termination_status)")

function load_system_case(path::AbstractString)::SystemGraphData
    resolved_path = resolve_system_case_path(path)
    document = try
        JSON3.read(read(resolved_path, String), Dict{String,Any})
    catch error
        throw(ArgumentError("system_case JSON could not be parsed: $(sprint(showerror, error))"))
    end

    validate_component_rules(document)

    system_case = SystemGraphData(
        required_string(document, "schema_version"),
        required_string(document, "case_name"),
        parse_system_nodes(required_vector(document, "nodes")),
        parse_system_edges(required_vector(document, "edges")),
        parse_system_periods(required_vector(document, "time_series")),
        optional_dict(document, "constraints"),
        load_solver_config(required_value(document, "solver")),
        abspath(resolved_path),
        get(document, "component_rules", nothing),
    )

    return validate_system_case(system_case)
end

function validate_system_case(system_case::SystemGraphData)::SystemGraphData
    validate_component_rules(system_case_dict(system_case))
    if !(system_case.schema_version in SYSTEM_SUPPORTED_SCHEMA_VERSIONS)
        throw(ArgumentError(
            "schema_version must be one of $(join(sort(collect(SYSTEM_SUPPORTED_SCHEMA_VERSIONS)), ", ")); got $(system_case.schema_version)",
        ))
    end

    node_ids = String[]
    for node in system_case.nodes
        if !(node.type in SYSTEM_KNOWN_NODE_TYPES)
            throw(ArgumentError("node $(node.id) has unsupported type $(node.type)"))
        end
        if node.id in node_ids
            throw(ArgumentError("node id $(node.id) is duplicated"))
        end
        if node.type == "hydro" && system_case.schema_version != SYSTEM_SCHEMA_VERSION_V2
            throw(ArgumentError("hydro nodes require schema_version $(SYSTEM_SCHEMA_VERSION_V2)"))
        end
        push!(node_ids, node.id)
    end

    bus_nodes = [node for node in system_case.nodes if node.type in SYSTEM_BUS_NODE_TYPES]
    if isempty(bus_nodes)
        throw(ArgumentError("system graph must contain exactly one bus or PCC node; found 0"))
    elseif length(bus_nodes) > 1
        throw(ArgumentError("system graph must contain exactly one bus or PCC node; found $(length(bus_nodes))"))
    end

    node_id_set = Set(node_ids)
    for edge in system_case.edges
        if !(edge.from in node_id_set)
            throw(ArgumentError("edge references missing node id $(edge.from)"))
        end
        if !(edge.to in node_id_set)
            throw(ArgumentError("edge references missing node id $(edge.to)"))
        end
    end

    validate_system_connectivity(system_case, bus_nodes[1].id)
    validate_system_time_series(system_case.time_series)
    validate_system_asset_time_series(system_case)
    for node in system_case.nodes
        if node.type == "battery"
            parse_system_battery_asset(node)
        elseif node.type == "renewable"
            parse_system_renewable_asset(node)
        elseif node.type == "grid"
            parse_system_grid_asset(node)
        elseif node.type == "hydro"
            parse_system_hydro_asset(node)
        end
    end

    return system_case
end

function validate_hydraulic_v3_system_case_document(document; allow_deferred_inflows::Bool = false)::Dict{String,Any}
    validate_component_rules(document)
    objective = get(document, "hydraulic_objective", "energy")
    if !(objective in ("energy", "market_value"))
        throw(ArgumentError("hydraulic_objective must be energy or market_value"))
    end
    schema_version = required_string(document, "schema_version")
    if schema_version != SYSTEM_SCHEMA_VERSION_V3
        throw(ArgumentError("schema_version must be $(SYSTEM_SCHEMA_VERSION_V3); got $(schema_version)"))
    end

    case_name = required_string(document, "case_name")
    load_solver_config(required_value(document, "solver"))
    periods = required_vector(document, "time_series")
    if isempty(periods) && !allow_deferred_inflows
        throw(ArgumentError("time_series must contain at least one period for hydraulic execution"))
    end
    network = required_dict(document, "hydraulic_network")
    nodes = required_vector(network, "nodes")
    reaches = required_vector(network, "reaches")
    plants = required_vector(network, "plants")
    units = required_vector(network, "units")
    required_time_series = required_vector(network, "required_time_series")

    node_ids = Set{String}()
    reservoir_count = 0
    for (index, raw_node) in enumerate(nodes)
        node = to_string_key_dict(raw_node)
        node_id = required_string(node, "id")
        node_type = required_string(node, "type")
        if node_id in node_ids
            throw(ArgumentError("hydraulic_network.nodes[$index] id $(node_id) is duplicated"))
        end
        if !(node_type in HYDRAULIC_V3_NODE_TYPES)
            throw(ArgumentError("hydraulic node $(node_id) has unsupported type $(node_type)"))
        end
        push!(node_ids, node_id)
        if node_type == "reservoir"
            reservoir_count += 1
            validate_hydraulic_v3_reservoir_node(node_id, node)
        end
    end
    if reservoir_count == 0
        throw(ArgumentError("hydraulic_network must contain at least one reservoir node"))
    end

    hydraulic_edges = Tuple{String,String}[]
    reach_ids_seen = Set{String}()
    horizon_start = isempty(periods) ? nothing : parse_required_datetime(required_value(first(periods), "timestamp"), "time_series[1].timestamp")
    for (index, raw_reach) in enumerate(reaches)
        reach = to_string_key_dict(raw_reach)
        reach_id = required_string(reach, "id")
        reach_id in reach_ids_seen && throw(ArgumentError("duplicate hydraulic reach $(reach_id)"))
        push!(reach_ids_seen, reach_id)
        reach_type = required_string(reach, "type")
        if !(reach_type in HYDRAULIC_V3_REACH_TYPES)
            throw(ArgumentError("reach $(reach_id) has unsupported type $(reach_type)"))
        end
        from_node = required_string(reach, "from_node")
        to_node = required_string(reach, "to_node")
        if !(from_node in node_ids)
            throw(ArgumentError("reach $(reach_id) from_node $(from_node) not found"))
        end
        if !(to_node in node_ids)
            throw(ArgumentError("reach $(reach_id) to_node $(to_node) not found"))
        end
        if from_node == to_node
            throw(ArgumentError("reach $(reach_id) must connect distinct nodes"))
        end
        if get(reach, "flow_behavior", nothing) !== nothing
            validate_hydraulic_v3_flow_behavior(reach, nodes)
        end
        routing_method = optional_string(reach, "routing_method", "none")
        travel_time_hours = optional_float(get(reach, "travel_time_hours", 0.0), "reach $(reach_id) travel_time_hours")
        if !(routing_method in ("none", "fixed_delay")) || travel_time_hours === nothing || !isfinite(travel_time_hours) || travel_time_hours < 0
            throw(ArgumentError("reach $(reach_id) requires none/fixed_delay routing and a finite nonnegative travel_time_hours"))
        end
        hydraulic_initial_arrivals(reach, horizon_start)
        flow_min = optional_float(get(reach, "flow_min_m3s", nothing), "reach $(reach_id) flow_min_m3s")
        if flow_min !== nothing && (!isfinite(flow_min) || flow_min < 0)
            throw(ArgumentError("reach $(reach_id) flow_min_m3s must be nonnegative"))
        end
        spill_penalty = optional_float(get(reach, "spill_penalty_usd_per_hm3", nothing), "reach $(reach_id) spill_penalty_usd_per_hm3")
        if spill_penalty !== nothing
            if !isfinite(spill_penalty) || spill_penalty < 0
                throw(ArgumentError("reach $(reach_id) spill_penalty_usd_per_hm3 must be nonnegative"))
            end
            if reach_type != "spillway"
                throw(ArgumentError("reach $(reach_id) spill_penalty_usd_per_hm3 is only supported on spillway reaches"))
            end
        end
        push!(hydraulic_edges, (from_node, to_node))
    end
    reach_ids_for_minimum_flow = Set(required_string(to_string_key_dict(reach), "id") for reach in reaches)

    plant_ids = Set{String}()
    plant_unit_ids = Dict{String,Set{String}}()
    for (index, raw_plant) in enumerate(plants)
        plant = to_string_key_dict(raw_plant)
        plant_id = required_string(plant, "id")
        if plant_id in plant_ids
            throw(ArgumentError("hydraulic_network.plants[$index] id $(plant_id) is duplicated"))
        end
        push!(plant_ids, plant_id)
        raw_unit_ids = required_vector(plant, "units")
        plant_unit_ids[plant_id] = Set(string(unit_id) for unit_id in raw_unit_ids)
    end
    if isempty(plant_ids)
        throw(ArgumentError("hydraulic_network must contain at least one plant"))
    end

    unit_ids = Set{String}()
    for (index, raw_unit) in enumerate(units)
        unit = to_string_key_dict(raw_unit)
        unit_id = required_string(unit, "id")
        if unit_id in unit_ids
            throw(ArgumentError("hydraulic_network.units[$index] id $(unit_id) is duplicated"))
        end
        push!(unit_ids, unit_id)
        plant_id = required_string(unit, "plant_id")
        if !(plant_id in plant_ids)
            throw(ArgumentError("unit $(unit_id) plant_id $(plant_id) not found"))
        end
        if !(unit_id in plant_unit_ids[plant_id])
            throw(ArgumentError("unit $(unit_id) is not listed by plant $(plant_id)"))
        end
        intake_node = required_string(unit, "intake_node")
        discharge_node = required_string(unit, "discharge_node")
        if !(intake_node in node_ids)
            throw(ArgumentError("unit $(unit_id) intake_node $(intake_node) not found"))
        end
        if !(discharge_node in node_ids)
            throw(ArgumentError("unit $(unit_id) discharge_node $(discharge_node) not found"))
        end
        if intake_node == discharge_node
            throw(ArgumentError("unit $(unit_id) intake_node and discharge_node must be distinct"))
        end
        unit_mode = optional_string(unit, "operation_mode", "generation")
        if unit_mode != "generation"
            throw(ArgumentError("unit $(unit_id) operation_mode $(unit_mode) is unsupported; only generation is supported"))
        end
        if optional_bool(unit, "is_reversible", false) || optional_bool(unit, "can_pump", false)
            throw(ArgumentError("unit $(unit_id) pumping or reversible operation is unsupported"))
        end
        validate_optional_nonnegative_number(unit, "min_power_mw", "unit $(unit_id)")
        validate_optional_nonnegative_number(unit, "max_power_mw", "unit $(unit_id)")
        validate_optional_nonnegative_number(unit, "min_flow_m3s", "unit $(unit_id)")
        validate_optional_nonnegative_number(unit, "max_flow_m3s", "unit $(unit_id)")
        unit_curves = required_dict(unit, "curves")
        if haskey(unit_curves, "head_power") || haskey(unit_curves, "flow_head_efficiency")
            throw(ArgumentError("unit $(unit_id) head-dependent generation is unsupported"))
        end
        if haskey(unit, "power_per_flow_mw_per_m3s")
            haskey(unit_curves, "flow_power") && throw(ArgumentError("unit $(unit_id) must select one flow-power relation"))
            factor = unit["power_per_flow_mw_per_m3s"]
            factor isa Real && !(factor isa Bool) && isfinite(factor) && factor >= 0 ||
                throw(ArgumentError("unit $(unit_id) requires a finite nonnegative power_per_flow_mw_per_m3s"))
        else
            validate_hydraulic_v3_curve(
                required_vector(unit_curves, "flow_power"),
                "unit $(unit_id) flow_power",
                "flow_m3s",
                "power_mw";
                nondecreasing_y = true,
            )
        end
        push!(hydraulic_edges, (intake_node, discharge_node))
    end
    if isempty(unit_ids)
        throw(ArgumentError("hydraulic_network must contain at least one unit"))
    end
    validate_hydraulic_v3_acyclic(hydraulic_edges)

    for raw_requirement in required_time_series
        requirement = to_string_key_dict(raw_requirement)
        entity_type = required_string(requirement, "entity_type")
        entity_id = required_string(requirement, "entity_id")
        signal_key = required_string(requirement, "signal_key")
        binding_status = required_string(requirement, "binding_status")
        if entity_type != "hydraulic_node"
            throw(ArgumentError("required_time_series entity_type $(entity_type) is not supported"))
        end
        if !(entity_id in node_ids)
            throw(ArgumentError("required_time_series entity_id $(entity_id) not found"))
        end
        if signal_key != "natural_inflow_m3s"
            throw(ArgumentError("required_time_series signal_key $(signal_key) is not supported"))
        end
        if !(binding_status in Set(["required", "bound"]))
            throw(ArgumentError("required_time_series binding_status $(binding_status) is not supported"))
        end
    end

    has_delayed_transport = any(Float64(get(reach, "travel_time_hours", 0.0)) > 0 for reach in reaches)
    observed_inflows = Set{String}()
    if allow_deferred_inflows
        for period in periods
            union!(observed_inflows, keys(required_dict(period, "natural_inflow_m3s")))
        end
    end
    previous_start = nothing
    previous_duration = 0.0
    for (index, raw_period) in enumerate(periods)
        period = to_string_key_dict(raw_period)
        if objective == "market_value"
            if haskey(period, "plant_price_usd_per_mwh")
                prices = to_string_key_dict(required_dict(period, "plant_price_usd_per_mwh"))
                if !issubset(Set(keys(prices)), plant_ids)
                    throw(ArgumentError("time_series[$index].plant_price_usd_per_mwh contains an unknown plant"))
                end
                for plant_id in Set(required_string(unit, "plant_id") for unit in units)
                    price = parse_required_float(required_value(prices, plant_id), "time_series[$index].plant_price_usd_per_mwh[$plant_id]")
                    isfinite(price) || throw(ArgumentError("time_series[$index].plant_price_usd_per_mwh[$plant_id] must be finite"))
                end
            else
                price = parse_required_float(required_value(period, "price_usd_per_mwh"), "time_series[$index].price_usd_per_mwh")
                isfinite(price) || throw(ArgumentError("time_series[$index].price_usd_per_mwh must be finite"))
            end
        end
        start = parse_required_datetime(required_value(period, "timestamp"), "time_series[$index].timestamp")
        duration_hours = parse_required_float(required_value(period, "duration_hours"), "time_series[$index].duration_hours")
        if !isfinite(duration_hours) || duration_hours <= 0
            throw(ArgumentError("time_series[$index].duration_hours must be positive"))
        end
        if has_delayed_transport && previous_start !== nothing
            elapsed_hours = Dates.value(start - previous_start) / 3_600_000
            if !isapprox(elapsed_hours, previous_duration; atol=1 / 3_600_000, rtol=0)
                throw(ArgumentError("delayed hydraulic transport requires consecutive intervals without gaps or overlaps (time_series[$index])"))
            end
        end
        previous_start, previous_duration = start, duration_hours
        inflows = to_string_key_dict(required_dict(period, "natural_inflow_m3s"))
        for raw_requirement in required_time_series
            requirement = to_string_key_dict(raw_requirement)
            entity_id = required_string(requirement, "entity_id")
            if !haskey(inflows, entity_id)
                allow_deferred_inflows && !(entity_id in observed_inflows) && continue
                throw(ArgumentError("time_series[$index].natural_inflow_m3s[$entity_id] is required"))
            end
            inflow = parse_required_float(inflows[entity_id], "time_series[$index].natural_inflow_m3s[$entity_id]")
            if !isfinite(inflow) || inflow < 0
                throw(ArgumentError("time_series[$index].natural_inflow_m3s[$entity_id] must be nonnegative"))
            end
        end
        if haskey(period, "minimum_flow_m3s")
            minimum_flows = to_string_key_dict(required_dict(period, "minimum_flow_m3s"))
            for (reach_id, raw_value) in minimum_flows
                if !(reach_id in reach_ids_for_minimum_flow)
                    throw(ArgumentError("time_series[$index].minimum_flow_m3s[$reach_id] does not match a reach"))
                end
                value = parse_required_float(raw_value, "time_series[$index].minimum_flow_m3s[$reach_id]")
                if !isfinite(value) || value < 0
                    throw(ArgumentError("time_series[$index].minimum_flow_m3s[$reach_id] must be nonnegative"))
                end
            end
        end
    end

    return Dict{String,Any}(
        "status" => "ok",
        "case_name" => case_name,
        "schema_version" => schema_version,
        "period_count" => length(periods),
        "hydraulic_network" => Dict{String,Any}(
            "nodes" => length(nodes),
            "reaches" => length(reaches),
            "plants" => length(plants),
            "units" => length(units),
            "required_time_series" => length(required_time_series),
        ),
        "component_rule_versions" => [COMPONENT_RULE_VERSION, HYDRAULIC_RULE_VERSION, TEMPORAL_RULE_VERSION, BUDGET_RULE_VERSION],
    )
end

function validate_hydraulic_v3_acyclic(edges::Vector{Tuple{String,String}})
    adjacency = Dict{String,Vector{String}}()
    for (from_node, to_node) in edges
        push!(get!(adjacency, from_node, String[]), to_node)
        get!(adjacency, to_node, String[])
    end

    visiting = Set{String}()
    visited = Set{String}()
    function visit(node::String)
        if node in visiting
            throw(ArgumentError("hydraulic_network contains unsupported cycle involving node $(node)"))
        end
        if node in visited
            return
        end
        push!(visiting, node)
        for next_node in get(adjacency, node, String[])
            visit(next_node)
        end
        delete!(visiting, node)
        push!(visited, node)
    end

    for node in keys(adjacency)
        visit(node)
    end
end

function validate_hydraulic_v3_reservoir_node(node_id::String, node::Dict{String,Any})
    reservoir = required_dict(node, "reservoir")
    storage_min = parse_required_float(required_value(reservoir, "storage_min_hm3"), "reservoir $(node_id) storage_min_hm3")
    storage_max = parse_required_float(required_value(reservoir, "storage_max_hm3"), "reservoir $(node_id) storage_max_hm3")
    initial_storage = parse_required_float(required_value(reservoir, "initial_storage_hm3"), "reservoir $(node_id) initial_storage_hm3")
    if !(storage_min < storage_max)
        throw(ArgumentError("reservoir $(node_id) storage_min_hm3 must be less than storage_max_hm3"))
    end
    if !(storage_min <= initial_storage <= storage_max)
        throw(ArgumentError("reservoir $(node_id) initial_storage_hm3 must be within storage bounds"))
    end
    terminal_condition = optional_string(reservoir, "terminal_condition", "none")
    if !(terminal_condition in Set(["none", "equal_initial", "min_terminal"]))
        throw(ArgumentError("reservoir $(node_id) terminal_condition must be one of none, equal_initial, min_terminal"))
    end
    if terminal_condition == "min_terminal"
        terminal_storage_min = parse_required_float(
            required_value(reservoir, "terminal_storage_min_hm3"),
            "reservoir $(node_id) terminal_storage_min_hm3",
        )
        if !(storage_min <= terminal_storage_min <= storage_max)
            throw(ArgumentError("reservoir $(node_id) terminal_storage_min_hm3 must be within storage bounds"))
        end
    end
    terminal_value = parse_required_float(
        get(reservoir, "terminal_water_value_usd_per_hm3", 0.0),
        "reservoir $(node_id) terminal_water_value_usd_per_hm3",
    )
    if !isfinite(terminal_value) || terminal_value < 0
        throw(ArgumentError("reservoir $(node_id) terminal_water_value_usd_per_hm3 must be nonnegative"))
    end

    points = required_vector(required_dict(node, "curves"), "storage_elevation")
    validate_hydraulic_v3_curve(
        points,
        "reservoir $(node_id) storage_elevation",
        "storage_hm3",
        "elevation_masl";
        nondecreasing_y = true,
    )
    storages = [
        parse_required_float(required_value(to_string_key_dict(point), "storage_hm3"), "reservoir $(node_id) storage_elevation storage_hm3")
        for point in points
    ]
    if storage_min < minimum(storages) || storage_max > maximum(storages)
        throw(ArgumentError("reservoir $(node_id) storage bounds must lie within storage_elevation domain"))
    end
end

function validate_hydraulic_v3_flow_behavior(reach, nodes)
    label = "reach $(reach["id"]) seepage"
    behavior = required_dict(reach, "flow_behavior")
    required_string(behavior, "kind") == "seepage" || throw(ArgumentError("$(label) unsupported behavior"))
    required_string(behavior, "level_timing") in ("start", "end") ||
        throw(ArgumentError("$(label) level_timing must be start or end"))
    source = only(filter(n -> n["id"] == reach["from_node"], nodes))
    source["type"] == "reservoir" || throw(ArgumentError("$(label) requires a reservoir source"))
    points = required_vector(behavior, "curve")
    validate_hydraulic_v3_curve(points, label, "elevation_masl", "flow_m3s"; nondecreasing_y=false)
    any(p -> p["flow_m3s"] < 0, points) && throw(ArgumentError("$(label) flows must be nonnegative"))
    levels = hydraulic_v3_curve_tuples(source["curves"]["storage_elevation"], "storage_hm3", "elevation_masl")
    lower = hydraulic_v3_interpolate(levels, Float64(source["reservoir"]["storage_min_hm3"]))
    upper = hydraulic_v3_interpolate(levels, Float64(source["reservoir"]["storage_max_hm3"]))
    points[1]["elevation_masl"] <= lower && points[end]["elevation_masl"] >= upper ||
        throw(ArgumentError("$(label) curve must cover the reservoir operating elevation range; extrapolation is disabled"))
end

"""Exact graph of a linear interpolant; adjacent weights prevent convex-hull shortcuts."""
function hydraulic_curve_value(model, input, points::Vector{Tuple{Float64,Float64}})
    if input isa Real
        points[1][1] <= input <= points[end][1] || throw(ArgumentError("curve input outside domain"))
        return hydraulic_v3_interpolate(points, Float64(input))
    end
    @constraint(model, input >= points[1][1])
    @constraint(model, input <= points[end][1])
    if length(points) == 2
        (x0, y0), (x1, y1) = points
        return y0 + (input - x0) * ((y1 - y0) / (x1 - x0))
    end
    weights = @variable(model, [1:length(points)], lower_bound = 0, upper_bound = 1)
    @constraint(model, sum(weights) == 1)
    @constraint(model, input == sum(weights[i] * points[i][1] for i in eachindex(points)))
    @constraint(model, weights in SOS2())
    return sum(weights[i] * points[i][2] for i in eachindex(points))
end

function validate_hydraulic_v3_curve(
    points,
    label::AbstractString,
    x_key::AbstractString,
    y_key::AbstractString;
    nondecreasing_y::Bool,
)
    if length(points) < 2
        throw(ArgumentError("$(label) curve must contain at least two points"))
    end
    xs = Float64[]
    ys = Float64[]
    for point in points
        point_dict = to_string_key_dict(point)
        push!(xs, parse_required_float(required_value(point_dict, x_key), "$(label) $(x_key)"))
        push!(ys, parse_required_float(required_value(point_dict, y_key), "$(label) $(y_key)"))
    end
    for index in 1:(length(xs) - 1)
        if !(xs[index] < xs[index + 1])
            throw(ArgumentError("$(label) $(x_key) must be strictly increasing"))
        end
        if nondecreasing_y && !(ys[index] <= ys[index + 1])
            throw(ArgumentError("$(label) $(y_key) must be nondecreasing"))
        end
    end
    for (index, value) in enumerate(vcat(xs, ys))
        if !isfinite(value)
            throw(ArgumentError("$(label) point[$index] must be finite"))
        end
    end
end

function validate_optional_nonnegative_number(config::Dict{String,Any}, key::AbstractString, label::AbstractString)
    if !haskey(config, key) || config[key] === nothing
        return
    end
    value = parse_required_float(config[key], "$(label) $(key)")
    if !isfinite(value) || value < 0
        throw(ArgumentError("$(label) $(key) must be nonnegative"))
    end
end

function hydraulic_unit_bounds(unit)
    flow_min = something(optional_float(get(unit, "min_flow_m3s", nothing), "min_flow_m3s"), 0.0)
    flow_max = something(optional_float(get(unit, "max_flow_m3s", nothing), "max_flow_m3s"), Inf)
    power_max = something(optional_float(get(unit, "max_power_mw", nothing), "max_power_mw"), Inf)
    if haskey(unit, "power_per_flow_mw_per_m3s")
        factor = unit["power_per_flow_mw_per_m3s"]
        if factor > 0
            flow_max = min(flow_max, power_max / factor)
            power_max = min(power_max, factor * flow_max)
        else
            power_max = 0.0
        end
    else
        curve = unit["curves"]["flow_power"]
        flow_min = max(flow_min, parse_required_float(first(curve)["flow_m3s"], "flow_m3s"))
        flow_max = min(flow_max, parse_required_float(last(curve)["flow_m3s"], "flow_m3s"))
        power_max = min(power_max, parse_required_float(last(curve)["power_mw"], "power_mw"))
    end
    return (; flow_min, flow_max, power_max)
end

function normalize_system_case(system_case::SystemGraphData)::SystemOptimizationData
    validate_system_case(system_case)

    bus_id = only([node.id for node in system_case.nodes if node.type in SYSTEM_BUS_NODE_TYPES])
    batteries = BatteryAssetParameters[]
    renewables = RenewableAssetParameters[]
    grids = GridAssetParameters[]
    loads = LoadAssetParameters[]
    hydros = HydroAssetParameters[]

    for node in system_case.nodes
        if node.type == "battery"
            push!(batteries, parse_system_battery_asset(node))
        elseif node.type == "renewable"
            push!(renewables, parse_system_renewable_asset(node))
        elseif node.type == "grid"
            push!(grids, parse_system_grid_asset(node))
        elseif node.type == "load"
            push!(loads, parse_system_load_asset(node))
        elseif node.type == "hydro"
            push!(hydros, parse_system_hydro_asset(node))
        end
    end

    if isempty(batteries)
        throw(ArgumentError("system graph must contain at least one battery node"))
    end
    if isempty(grids)
        throw(ArgumentError("system graph must contain at least one grid node"))
    end

    timestamps = [period.timestamp for period in system_case.time_series]
    prices = [period.price_usd_per_mwh for period in system_case.time_series]
    import_prices = [period.import_price_usd_per_mwh for period in system_case.time_series]
    export_prices = [period.export_price_usd_per_mwh for period in system_case.time_series]
    uses_separate_prices = [period.uses_separate_prices for period in system_case.time_series]
    durations = [period.duration_hours for period in system_case.time_series]
    availability = zeros(length(renewables), length(system_case.time_series))
    load_demand = zeros(length(loads), length(system_case.time_series))
    hydro_inflow = zeros(length(hydros), length(system_case.time_series))

    for (renewable_index, renewable) in enumerate(renewables)
        for (period_index, period) in enumerate(system_case.time_series)
            if !haskey(period.renewable_available_power_mw, renewable.id)
                throw(ArgumentError(
                    "renewable_available_power_mw for asset $(renewable.id) is required at time_series[$period_index]",
                ))
            end

            value = period.renewable_available_power_mw[renewable.id]
            if !isfinite(value) || value < 0
                throw(ArgumentError(
                    "renewable_available_power_mw[$(renewable.id)] at time_series[$period_index] must be nonnegative; got $value",
                ))
            end
            availability[renewable_index, period_index] = value
        end
    end

    for (load_index, load) in enumerate(loads)
        for (period_index, period) in enumerate(system_case.time_series)
            load_demand[load_index, period_index] = period.load_demand_mw[load.id]
        end
    end

    for (hydro_index, hydro) in enumerate(hydros)
        for (period_index, period) in enumerate(system_case.time_series)
            hydro_inflow[hydro_index, period_index] = period.hydro_inflow_m3s[hydro.id]
        end
    end

    return SystemOptimizationData(
        system_case.case_name,
        system_case.schema_version,
        bus_id,
        batteries,
        renewables,
        grids,
        loads,
        hydros,
        timestamps,
        prices,
        import_prices,
        export_prices,
        uses_separate_prices,
        durations,
        availability,
        load_demand,
        hydro_inflow,
        system_case.solver,
        system_case,
    )
end

function parse_system_renewable_asset(node::SystemNode)::RenewableAssetParameters
    penalty = optional_float(
        get(node.attributes, "curtailment_penalty_usd_per_mwh", 0.0),
        "curtailment_penalty_usd_per_mwh",
    )
    if !isfinite(penalty) || penalty < 0
        throw(ArgumentError(
            "renewable $(node.id) curtailment_penalty_usd_per_mwh must be nonnegative; got $penalty",
        ))
    end

    return RenewableAssetParameters(node.id, penalty)
end

function parse_system_load_asset(node::SystemNode)::LoadAssetParameters
    return LoadAssetParameters(node.id)
end

function parse_system_grid_asset(node::SystemNode)::GridAssetParameters
    import_limit = optional_float(get(node.attributes, "import_power_max_mw", nothing), "import_power_max_mw")
    export_limit = optional_float(get(node.attributes, "export_power_max_mw", nothing), "export_power_max_mw")
    if import_limit !== nothing && (!isfinite(import_limit) || import_limit < 0)
        throw(ArgumentError("grid $(node.id) import_power_max_mw must be nonnegative; got $import_limit"))
    end
    if export_limit !== nothing && (!isfinite(export_limit) || export_limit < 0)
        throw(ArgumentError("grid $(node.id) export_power_max_mw must be nonnegative; got $export_limit"))
    end

    return GridAssetParameters(
        node.id,
        import_limit,
        export_limit,
        optional_bool(node.attributes, "prevent_simultaneous_grid_import_export", true),
    )
end

function parse_system_battery_asset(node::SystemNode)::BatteryAssetParameters
    battery = BatteryAssetParameters(
        node.id,
        BESSParameters(
            required_float(node.attributes, "charge_power_max_mw"),
            required_float(node.attributes, "discharge_power_max_mw"),
            required_float(node.attributes, "energy_min_mwh"),
            required_float(node.attributes, "energy_max_mwh"),
            required_float(node.attributes, "initial_energy_mwh"),
            required_float(node.attributes, "charge_efficiency"),
            required_float(node.attributes, "discharge_efficiency"),
            required_float(node.attributes, "degradation_cost_per_mwh_delta_soc"),
        ),
        ConstraintConfig(
            optional_bool(node.attributes, "prevent_simultaneous_charge_discharge", true),
            optional_string(node.attributes, "terminal_condition", "equal_initial"),
            optional_float(get(node.attributes, "terminal_energy_min_mwh", nothing), "terminal_energy_min_mwh"),
            optional_bool(node.attributes, "degradation_linear_delta_soc", true),
        ),
    )

    validate_system_battery(node.id, battery.parameters, battery.constraints)
    return battery
end

function parse_system_hydro_asset(node::SystemNode)::HydroAssetParameters
    storage_min = required_float(node.attributes, "storage_min_hm3")
    storage_max = required_float(node.attributes, "storage_max_hm3")
    initial_storage = required_float(node.attributes, "initial_storage_hm3")
    terminal_condition = optional_string(node.attributes, "terminal_condition", "none")
    terminal_storage_min = optional_float(
        get(node.attributes, "terminal_storage_min_hm3", nothing),
        "terminal_storage_min_hm3",
    )
    terminal_water_value = optional_float(
        get(node.attributes, "terminal_water_value_usd_per_hm3", 0.0),
        "terminal_water_value_usd_per_hm3",
    )
    spill_penalty = optional_float(
        get(node.attributes, "spill_penalty_usd_per_hm3", 0.0),
        "spill_penalty_usd_per_hm3",
    )
    minimum_release = optional_float(get(node.attributes, "minimum_release_m3s", 0.0), "minimum_release_m3s")
    generation_mode = required_string(node.attributes, "generation_mode")
    power_per_flow = optional_float(
        get(node.attributes, "power_per_flow_mw_per_m3s", nothing),
        "power_per_flow_mw_per_m3s",
    )
    power_max = optional_float(get(node.attributes, "power_max_mw", nothing), "power_max_mw")
    turbine_flow_min = optional_float(get(node.attributes, "turbine_flow_min_m3s", nothing), "turbine_flow_min_m3s")
    turbine_flow_max = optional_float(get(node.attributes, "turbine_flow_max_m3s", nothing), "turbine_flow_max_m3s")
    generation_curve = generation_mode == "piecewise_linear" ?
                       parse_hydro_generation_curve(required_vector(node.attributes, "generation_curve"), node.id) :
                       Tuple{Float64,Float64}[]
    reservoir_curve = parse_hydro_reservoir_curve(required_vector(node.attributes, "reservoir_curve"), node.id)

    hydro = HydroAssetParameters(
        node.id,
        storage_min,
        storage_max,
        initial_storage,
        terminal_condition,
        terminal_storage_min,
        terminal_water_value,
        spill_penalty,
        minimum_release,
        generation_mode,
        power_per_flow,
        power_max,
        turbine_flow_min,
        turbine_flow_max,
        generation_curve,
        reservoir_curve,
    )

    validate_system_hydro(hydro)
    return hydro
end

function validate_system_hydro(hydro::HydroAssetParameters)
    if !isfinite(hydro.storage_min_hm3) || !isfinite(hydro.storage_max_hm3) ||
       !(hydro.storage_min_hm3 < hydro.storage_max_hm3)
        throw(ArgumentError(
            "hydro $(hydro.id) storage_min_hm3 must be less than storage_max_hm3",
        ))
    end
    if !isfinite(hydro.initial_storage_hm3) ||
       hydro.initial_storage_hm3 < hydro.storage_min_hm3 ||
       hydro.initial_storage_hm3 > hydro.storage_max_hm3
        throw(ArgumentError("hydro $(hydro.id) initial_storage_hm3 must be within storage bounds"))
    end
    if !(hydro.terminal_condition in ("none", "equal_initial", "min_terminal"))
        throw(ArgumentError("hydro $(hydro.id) terminal_condition must be one of none, equal_initial, min_terminal"))
    end
    if hydro.terminal_condition == "min_terminal" && hydro.terminal_storage_min_hm3 === nothing
        throw(ArgumentError("hydro $(hydro.id) terminal_storage_min_hm3 is required when terminal_condition is min_terminal"))
    end
    if hydro.terminal_storage_min_hm3 !== nothing &&
       (hydro.terminal_storage_min_hm3 < hydro.storage_min_hm3 ||
        hydro.terminal_storage_min_hm3 > hydro.storage_max_hm3)
        throw(ArgumentError("hydro $(hydro.id) terminal_storage_min_hm3 must be within storage bounds"))
    end
    if !isfinite(hydro.terminal_water_value_usd_per_hm3) || hydro.terminal_water_value_usd_per_hm3 < 0
        throw(ArgumentError("hydro $(hydro.id) terminal_water_value_usd_per_hm3 must be nonnegative"))
    end
    if !isfinite(hydro.spill_penalty_usd_per_hm3) || hydro.spill_penalty_usd_per_hm3 < 0
        throw(ArgumentError("hydro $(hydro.id) spill_penalty_usd_per_hm3 must be nonnegative"))
    end
    if !isfinite(hydro.minimum_release_m3s) || hydro.minimum_release_m3s < 0
        throw(ArgumentError("hydro $(hydro.id) minimum_release_m3s must be nonnegative"))
    end
    if !(hydro.generation_mode in ("linear", "piecewise_linear"))
        throw(ArgumentError("hydro $(hydro.id) generation_mode must be one of linear, piecewise_linear"))
    end
    if hydro.generation_mode == "linear"
        if hydro.power_per_flow_mw_per_m3s === nothing
            throw(ArgumentError("hydro $(hydro.id) power_per_flow_mw_per_m3s is required for linear generation"))
        end
        if !isfinite(hydro.power_per_flow_mw_per_m3s) || hydro.power_per_flow_mw_per_m3s < 0
            throw(ArgumentError("hydro $(hydro.id) power_per_flow_mw_per_m3s must be nonnegative"))
        end
        if hydro.turbine_flow_max_m3s === nothing
            throw(ArgumentError("hydro $(hydro.id) turbine_flow_max_m3s is required for linear generation"))
        end
    end
    if hydro.power_max_mw !== nothing && (!isfinite(hydro.power_max_mw) || hydro.power_max_mw < 0)
        throw(ArgumentError("hydro $(hydro.id) power_max_mw must be nonnegative"))
    end
    if hydro.turbine_flow_min_m3s !== nothing &&
       (!isfinite(hydro.turbine_flow_min_m3s) || hydro.turbine_flow_min_m3s < 0)
        throw(ArgumentError("hydro $(hydro.id) turbine_flow_min_m3s must be nonnegative"))
    end
    if hydro.turbine_flow_max_m3s !== nothing &&
       (!isfinite(hydro.turbine_flow_max_m3s) || hydro.turbine_flow_max_m3s < 0)
        throw(ArgumentError("hydro $(hydro.id) turbine_flow_max_m3s must be nonnegative"))
    end
    if hydro.turbine_flow_min_m3s !== nothing &&
       hydro.turbine_flow_max_m3s !== nothing &&
       hydro.turbine_flow_min_m3s > hydro.turbine_flow_max_m3s
        throw(ArgumentError("hydro $(hydro.id) turbine_flow_min_m3s must not exceed turbine_flow_max_m3s"))
    end
    if hydro.generation_mode == "piecewise_linear"
        curve_min = first(hydro.generation_curve)[1]
        curve_max = last(hydro.generation_curve)[1]
        for (name, value) in (
            ("turbine_flow_min_m3s", hydro.turbine_flow_min_m3s),
            ("turbine_flow_max_m3s", hydro.turbine_flow_max_m3s),
        )
            if value !== nothing && (value < curve_min || value > curve_max)
                throw(ArgumentError("hydro $(hydro.id) $name must lie within generation_curve domain"))
            end
        end
    end

    curve_min = first(hydro.reservoir_curve)[1]
    curve_max = last(hydro.reservoir_curve)[1]
    storage_values = Pair{String,Float64}[
        "storage_min_hm3" => hydro.storage_min_hm3,
        "storage_max_hm3" => hydro.storage_max_hm3,
        "initial_storage_hm3" => hydro.initial_storage_hm3,
    ]
    if hydro.terminal_storage_min_hm3 !== nothing
        push!(storage_values, "terminal_storage_min_hm3" => hydro.terminal_storage_min_hm3)
    end
    for (name, value) in storage_values
        if value < curve_min || value > curve_max
            throw(ArgumentError("hydro $(hydro.id) $name must lie within reservoir_curve domain"))
        end
    end
end

function parse_hydro_generation_curve(curve_values, hydro_id::String)::Vector{Tuple{Float64,Float64}}
    if length(curve_values) < 2
        throw(ArgumentError("hydro $hydro_id generation_curve must contain at least two breakpoints"))
    end

    curve = Tuple{Float64,Float64}[]
    previous_flow = nothing
    for (index, point) in enumerate(curve_values)
        point_dict = to_string_key_dict(point)
        flow = parse_required_float(
            required_value(point_dict, "flow_m3s"),
            "generation_curve[$index].flow_m3s",
        )
        power = parse_required_float(
            required_value(point_dict, "power_mw"),
            "generation_curve[$index].power_mw",
        )
        if !isfinite(flow) || flow < 0
            throw(ArgumentError("hydro $hydro_id generation_curve flow_m3s must be nonnegative and finite"))
        end
        if previous_flow !== nothing && !(previous_flow < flow)
            throw(ArgumentError("hydro $hydro_id generation_curve flow_m3s must be strictly increasing"))
        end
        if !isfinite(power) || power < 0
            throw(ArgumentError("hydro $hydro_id generation_curve power_mw must be nonnegative and finite"))
        end
        push!(curve, (flow, power))
        previous_flow = flow
    end

    return curve
end

function parse_hydro_reservoir_curve(curve_values, hydro_id::String)::Vector{Tuple{Float64,Float64}}
    if length(curve_values) < 2
        throw(ArgumentError("hydro $hydro_id reservoir_curve must contain at least two breakpoints"))
    end

    curve = Tuple{Float64,Float64}[]
    previous_storage = nothing
    previous_elevation = nothing
    for (index, point) in enumerate(curve_values)
        point_dict = to_string_key_dict(point)
        storage = parse_required_float(
            required_value(point_dict, "storage_hm3"),
            "reservoir_curve[$index].storage_hm3",
        )
        elevation = parse_required_float(
            required_value(point_dict, "elevation_masl"),
            "reservoir_curve[$index].elevation_masl",
        )
        if !isfinite(storage)
            throw(ArgumentError("hydro $hydro_id reservoir_curve storage_hm3 must be finite"))
        end
        if !isfinite(elevation)
            throw(ArgumentError("hydro $hydro_id reservoir_curve elevation_masl must be finite"))
        end
        if previous_storage !== nothing && !(previous_storage < storage)
            throw(ArgumentError("hydro $hydro_id reservoir_curve storage_hm3 must be strictly increasing"))
        end
        if previous_elevation !== nothing && elevation < previous_elevation
            throw(ArgumentError("hydro $hydro_id reservoir_curve elevation_masl must be nondecreasing"))
        end
        push!(curve, (storage, elevation))
        previous_storage = storage
        previous_elevation = elevation
    end

    return curve
end

function build_system_dispatch_model(data::SystemOptimizationData)::SystemDispatchModel
    if data.solver.name != "HiGHS"
        throw(ArgumentError("only HiGHS solver is supported; got $(data.solver.name)"))
    end

    n_batteries = length(data.batteries)
    n_renewables = length(data.renewables)
    n_grids = length(data.grids)
    n_loads = length(data.loads)
    n_hydros = length(data.hydros)
    n_periods = length(data.timestamp)

    model = Model(HiGHS.Optimizer)
    set_silent(model)

    for (name, value) in data.solver.options
        set_optimizer_attribute(model, name, value)
    end

    @variable(model, p_battery_charge_mw[1:n_batteries, 1:n_periods] >= 0)
    @variable(model, p_battery_discharge_mw[1:n_batteries, 1:n_periods] >= 0)
    @variable(model, battery_energy_mwh[1:n_batteries, 1:n_periods])
    @variable(model, p_renewable_used_mw[1:n_renewables, 1:n_periods] >= 0)
    @variable(model, p_renewable_curtailed_mw[1:n_renewables, 1:n_periods] >= 0)
    @variable(model, hydro_turbine_flow_m3s[1:n_hydros, 1:n_periods] >= 0)
    @variable(model, hydro_spill_flow_m3s[1:n_hydros, 1:n_periods] >= 0)
    @variable(model, hydro_power_mw[1:n_hydros, 1:n_periods] >= 0)
    @variable(model, hydro_storage_hm3[1:n_hydros, 1:n_periods])
    @variable(model, hydro_reservoir_elevation_masl[1:n_hydros, 1:n_periods])

    grid_import_bounds = system_grid_import_bounds(data)
    grid_export_bounds = system_grid_export_bounds(data)
    @variable(model, 0 <= p_grid_import_mw[grid in 1:n_grids, period in 1:n_periods] <= grid_import_bounds[grid])
    @variable(model, 0 <= p_grid_export_mw[grid in 1:n_grids, period in 1:n_periods] <= grid_export_bounds[grid])

    is_grid_importing = nothing
    if any(grid.prevent_simultaneous_grid_import_export for grid in data.grids)
        @variable(model, is_grid_importing[1:n_grids, 1:n_periods], Bin)

        for (grid_index, grid) in enumerate(data.grids)
            if grid.prevent_simultaneous_grid_import_export
                @constraint(
                    model,
                    [period in 1:n_periods],
                    p_grid_import_mw[grid_index, period] <= grid_import_bounds[grid_index] * is_grid_importing[grid_index, period]
                )
                @constraint(
                    model,
                    [period in 1:n_periods],
                    p_grid_export_mw[grid_index, period] <=
                    grid_export_bounds[grid_index] * (1 - is_grid_importing[grid_index, period])
                )
            else
                @constraint(model, [period in 1:n_periods], is_grid_importing[grid_index, period] == 0)
            end
        end
    end

    delta_soc_abs_mwh = nothing
    if any(battery.constraints.degradation_linear_delta_soc for battery in data.batteries)
        @variable(model, 0 <= delta_soc_abs_mwh[1:n_batteries, 1:n_periods])
    end

    is_battery_charging = nothing
    if any(battery.constraints.prevent_simultaneous_charge_discharge for battery in data.batteries)
        @variable(model, is_battery_charging[1:n_batteries, 1:n_periods], Bin)
    end

    for (battery_index, battery_asset) in enumerate(data.batteries)
        bess = battery_asset.parameters
        constraints = battery_asset.constraints

        @constraint(
            model,
            [period in 1:n_periods],
            p_battery_charge_mw[battery_index, period] <= bess.charge_power_max_mw
        )
        @constraint(
            model,
            [period in 1:n_periods],
            p_battery_discharge_mw[battery_index, period] <= bess.discharge_power_max_mw
        )
        @constraint(
            model,
            [period in 1:n_periods],
            bess.energy_min_mwh <= battery_energy_mwh[battery_index, period] <= bess.energy_max_mwh
        )

        if constraints.prevent_simultaneous_charge_discharge
            @constraint(
                model,
                [period in 1:n_periods],
                p_battery_charge_mw[battery_index, period] <=
                bess.charge_power_max_mw * is_battery_charging[battery_index, period]
            )
            @constraint(
                model,
                [period in 1:n_periods],
                p_battery_discharge_mw[battery_index, period] <=
                bess.discharge_power_max_mw * (1 - is_battery_charging[battery_index, period])
            )
        elseif is_battery_charging !== nothing
            @constraint(model, [period in 1:n_periods], is_battery_charging[battery_index, period] == 0)
        end

        @constraint(
            model,
            battery_energy_mwh[battery_index, 1] ==
            bess.initial_energy_mwh +
            bess.charge_efficiency * p_battery_charge_mw[battery_index, 1] * data.duration_hours[1] -
            (p_battery_discharge_mw[battery_index, 1] / bess.discharge_efficiency) * data.duration_hours[1]
        )

        for period in 2:n_periods
            @constraint(
                model,
                battery_energy_mwh[battery_index, period] ==
                battery_energy_mwh[battery_index, period - 1] +
                bess.charge_efficiency * p_battery_charge_mw[battery_index, period] * data.duration_hours[period] -
                (p_battery_discharge_mw[battery_index, period] / bess.discharge_efficiency) * data.duration_hours[period]
            )
        end

        if constraints.terminal_condition == "equal_initial"
            @constraint(model, battery_energy_mwh[battery_index, n_periods] == bess.initial_energy_mwh)
        elseif constraints.terminal_condition == "min_terminal"
            @constraint(model, battery_energy_mwh[battery_index, n_periods] >= constraints.terminal_energy_min_mwh)
        end

        if constraints.degradation_linear_delta_soc
            @constraint(
                model,
                delta_soc_abs_mwh[battery_index, 1] >= battery_energy_mwh[battery_index, 1] - bess.initial_energy_mwh
            )
            @constraint(
                model,
                delta_soc_abs_mwh[battery_index, 1] >= bess.initial_energy_mwh - battery_energy_mwh[battery_index, 1]
            )

            for period in 2:n_periods
                @constraint(
                    model,
                    delta_soc_abs_mwh[battery_index, period] >=
                    battery_energy_mwh[battery_index, period] - battery_energy_mwh[battery_index, period - 1]
                )
                @constraint(
                    model,
                    delta_soc_abs_mwh[battery_index, period] >=
                    battery_energy_mwh[battery_index, period - 1] - battery_energy_mwh[battery_index, period]
                )
            end
        elseif delta_soc_abs_mwh !== nothing
            @constraint(model, [period in 1:n_periods], delta_soc_abs_mwh[battery_index, period] == 0)
        end
    end

    for (hydro_index, hydro) in enumerate(data.hydros)
        @constraint(
            model,
            [period in 1:n_periods],
            hydro.storage_min_hm3 <= hydro_storage_hm3[hydro_index, period] <= hydro.storage_max_hm3
        )
        @constraint(
            model,
            [period in 1:n_periods],
            hydro_turbine_flow_m3s[hydro_index, period] <= hydro_turbine_flow_upper_bound(hydro)
        )
        turbine_flow_lower_bound = hydro_turbine_flow_lower_bound(hydro)
        if turbine_flow_lower_bound > 0.0
            @constraint(
                model,
                [period in 1:n_periods],
                hydro_turbine_flow_m3s[hydro_index, period] >= turbine_flow_lower_bound
            )
        end
        @constraint(
            model,
            [period in 1:n_periods],
            hydro_turbine_flow_m3s[hydro_index, period] + hydro_spill_flow_m3s[hydro_index, period] >=
            hydro.minimum_release_m3s
        )
        if hydro.generation_mode == "linear"
            @constraint(
                model,
                [period in 1:n_periods],
                hydro_power_mw[hydro_index, period] ==
                hydro.power_per_flow_mw_per_m3s * hydro_turbine_flow_m3s[hydro_index, period]
            )
        else
            flow_breakpoints = hydro_generation_flow_breakpoints(hydro)
            power_breakpoints = hydro_generation_power_breakpoints(hydro)
            for period in 1:n_periods
                piecewise_power = PiecewiseLinearOpt.piecewiselinear(
                    model,
                    hydro_turbine_flow_m3s[hydro_index, period],
                    flow_breakpoints,
                    power_breakpoints,
                )
                @constraint(model, hydro_power_mw[hydro_index, period] == piecewise_power)
            end
        end
        if hydro.power_max_mw !== nothing
            @constraint(
                model,
                [period in 1:n_periods],
                hydro_power_mw[hydro_index, period] <= hydro.power_max_mw
            )
        end
        storage_breakpoints = hydro_reservoir_storage_breakpoints(hydro)
        elevation_breakpoints = hydro_reservoir_elevation_breakpoints(hydro)
        for period in 1:n_periods
            piecewise_elevation = PiecewiseLinearOpt.piecewiselinear(
                model,
                hydro_storage_hm3[hydro_index, period],
                storage_breakpoints,
                elevation_breakpoints,
            )
            @constraint(model, hydro_reservoir_elevation_masl[hydro_index, period] == piecewise_elevation)
        end

        @constraint(
            model,
            hydro_storage_hm3[hydro_index, 1] ==
            hydro.initial_storage_hm3 +
            data.hydro_inflow_m3s[hydro_index, 1] * data.duration_hours[1] * HM3_PER_M3S_HOUR -
            hydro_turbine_flow_m3s[hydro_index, 1] * data.duration_hours[1] * HM3_PER_M3S_HOUR -
            hydro_spill_flow_m3s[hydro_index, 1] * data.duration_hours[1] * HM3_PER_M3S_HOUR
        )

        for period in 2:n_periods
            @constraint(
                model,
                hydro_storage_hm3[hydro_index, period] ==
                hydro_storage_hm3[hydro_index, period - 1] +
                data.hydro_inflow_m3s[hydro_index, period] * data.duration_hours[period] * HM3_PER_M3S_HOUR -
                hydro_turbine_flow_m3s[hydro_index, period] * data.duration_hours[period] * HM3_PER_M3S_HOUR -
                hydro_spill_flow_m3s[hydro_index, period] * data.duration_hours[period] * HM3_PER_M3S_HOUR
            )
        end

        if hydro.terminal_condition == "equal_initial"
            @constraint(model, hydro_storage_hm3[hydro_index, n_periods] == hydro.initial_storage_hm3)
        elseif hydro.terminal_condition == "min_terminal"
            @constraint(model, hydro_storage_hm3[hydro_index, n_periods] >= hydro.terminal_storage_min_hm3)
        end
    end

    @constraint(
        model,
        [renewable in 1:n_renewables, period in 1:n_periods],
        p_renewable_used_mw[renewable, period] + p_renewable_curtailed_mw[renewable, period] ==
        data.renewable_available_power_mw[renewable, period]
    )

    @constraint(
        model,
        [period in 1:n_periods],
        sum(p_grid_import_mw[grid, period] for grid in 1:n_grids) +
        sum(p_renewable_used_mw[renewable, period] for renewable in 1:n_renewables) +
        sum(p_battery_discharge_mw[battery, period] for battery in 1:n_batteries) +
        sum(hydro_power_mw[hydro, period] for hydro in 1:n_hydros) ==
        sum(p_grid_export_mw[grid, period] for grid in 1:n_grids) +
        sum(p_battery_charge_mw[battery, period] for battery in 1:n_batteries) +
        sum(data.load_demand_mw[load, period] for load in 1:n_loads)
    )

    market_value_objective = sum(
        (
            data.export_price_usd_per_mwh[period] *
            sum(p_grid_export_mw[grid, period] for grid in 1:n_grids) -
            data.import_price_usd_per_mwh[period] *
            sum(p_grid_import_mw[grid, period] for grid in 1:n_grids)
        ) *
        data.duration_hours[period] for period in 1:n_periods
    )

    battery_degradation_cost_objective = sum(
        battery_asset.constraints.degradation_linear_delta_soc ?
        battery_asset.parameters.degradation_cost_per_mwh_delta_soc * delta_soc_abs_mwh[battery_index, period] :
        0.0 for (battery_index, battery_asset) in enumerate(data.batteries), period in 1:n_periods
    )

    curtailment_penalty_objective = sum(
        data.renewables[renewable].curtailment_penalty_usd_per_mwh *
        p_renewable_curtailed_mw[renewable, period] *
        data.duration_hours[period] for renewable in 1:n_renewables, period in 1:n_periods;
        init = 0.0,
    )

    hydro_spill_penalty_objective = sum(
        data.hydros[hydro].spill_penalty_usd_per_hm3 *
        hydro_spill_flow_m3s[hydro, period] *
        data.duration_hours[period] *
        HM3_PER_M3S_HOUR for hydro in 1:n_hydros, period in 1:n_periods;
        init = 0.0,
    )
    hydro_terminal_water_value_objective = sum(
        data.hydros[hydro].terminal_water_value_usd_per_hm3 *
        hydro_storage_hm3[hydro, n_periods] for hydro in 1:n_hydros;
        init = 0.0,
    )

    @objective(
        model,
        Max,
        market_value_objective -
        battery_degradation_cost_objective -
        curtailment_penalty_objective -
        hydro_spill_penalty_objective +
        hydro_terminal_water_value_objective
    )

    if data.graph.component_rules !== nothing
        rules = data.graph.component_rules
        validate_component_rules(system_case_dict(data.graph))
        assets = Dict("battery" => data.batteries, "hydro" => data.hydros, "grid" => data.grids,
                      "renewable" => data.renewables, "load" => data.loads)
        indices = Dict(o["id"] => findfirst(h -> h.id == o["component_key"], assets[o["kind"]]) for o in rules["objects"])
        variables = Dict("caudal" => hydro_turbine_flow_m3s, "potencia" => hydro_power_mw,
                         "almacenamiento" => hydro_storage_hm3, "vertimiento" => hydro_spill_flow_m3s,
                         "carga" => p_battery_charge_mw, "descarga" => p_battery_discharge_mw, "energia" => battery_energy_mwh,
                         "importacion" => p_grid_import_mw, "exportacion" => p_grid_export_mw,
                         "generacion" => p_renewable_used_mw, "recorte" => p_renewable_curtailed_mw)
        for row in rules["rows"]
            expression = AffExpr(Float64(row["constant"]))
            for term in row["terms"]
                add_to_expression!(expression, Float64(term["coefficient"]), variables[term["variable"]][indices[term["object_id"]], term["period"] + 1])
            end
            if row["relation"] == "<="
                @constraint(model, expression <= 0)
            elseif row["relation"] == ">="
                @constraint(model, expression >= 0)
            else
                @constraint(model, expression == 0)
            end
        end
    end

    return SystemDispatchModel(
        model,
        p_battery_charge_mw,
        p_battery_discharge_mw,
        battery_energy_mwh,
        delta_soc_abs_mwh,
        is_battery_charging,
        p_renewable_used_mw,
        p_renewable_curtailed_mw,
        p_grid_import_mw,
        p_grid_export_mw,
        is_grid_importing,
        hydro_turbine_flow_m3s,
        hydro_spill_flow_m3s,
        hydro_power_mw,
        hydro_storage_hm3,
        hydro_reservoir_elevation_masl,
    )
end

function solve_system_dispatch(system_case::SystemGraphData; kwargs...)::SystemDispatchResult
    return solve_system_dispatch(normalize_system_case(system_case); kwargs...)
end

function solve_system_dispatch(data::SystemOptimizationData; progress_path = nothing, solver_log_path = nothing)::SystemDispatchResult
    emit_run_progress(progress_path, "building", "Construyendo el modelo de optimización en Julia.")
    dispatch_model = build_system_dispatch_model(data)
    optimize_with_progress!(dispatch_model.model; progress_path, solver_log_path)

    termination = string(termination_status(dispatch_model.model))
    solver_status = raw_solver_status(dispatch_model.model, termination)
    if !has_values(dispatch_model.model)
        throw(NoPrimalSolution(termination, string(primal_status(dispatch_model.model))))
    end

    p_battery_charge = value.(dispatch_model.p_battery_charge_mw)
    p_battery_discharge = value.(dispatch_model.p_battery_discharge_mw)
    battery_energy = value.(dispatch_model.battery_energy_mwh)
    p_renewable_used = value.(dispatch_model.p_renewable_used_mw)
    p_renewable_curtailed = value.(dispatch_model.p_renewable_curtailed_mw)
    p_grid_import = value.(dispatch_model.p_grid_import_mw)
    p_grid_export = value.(dispatch_model.p_grid_export_mw)
    hydro_turbine_flow = value.(dispatch_model.hydro_turbine_flow_m3s)
    hydro_spill_flow = value.(dispatch_model.hydro_spill_flow_m3s)
    hydro_power = value.(dispatch_model.hydro_power_mw)
    hydro_storage = value.(dispatch_model.hydro_storage_hm3)
    hydro_elevation = value.(dispatch_model.hydro_reservoir_elevation_masl)

    battery_delta_soc_abs = realized_system_delta_soc_abs(data, battery_energy)
    grid_import = period_sum(p_grid_import, length(data.timestamp))
    grid_export = period_sum(p_grid_export, length(data.timestamp))
    import_cost = data.import_price_usd_per_mwh .* grid_import .* data.duration_hours
    export_revenue = data.export_price_usd_per_mwh .* grid_export .* data.duration_hours
    market_value = export_revenue .- import_cost
    battery_degradation_cost = zeros(size(battery_delta_soc_abs))
    for (battery_index, battery_asset) in enumerate(data.batteries)
        if battery_asset.constraints.degradation_linear_delta_soc
            battery_degradation_cost[battery_index, :] .=
                battery_asset.parameters.degradation_cost_per_mwh_delta_soc .* battery_delta_soc_abs[battery_index, :]
        end
    end

    curtailment_penalty = zeros(size(p_renewable_curtailed))
    for (renewable_index, renewable) in enumerate(data.renewables)
        curtailment_penalty[renewable_index, :] .=
            renewable.curtailment_penalty_usd_per_mwh .* p_renewable_curtailed[renewable_index, :] .* data.duration_hours
    end
    hydro_inflow_volume = hydro_volume_matrix(data.hydro_inflow_m3s, data.duration_hours)
    hydro_turbine_volume = hydro_volume_matrix(hydro_turbine_flow, data.duration_hours)
    hydro_spill_volume = hydro_volume_matrix(hydro_spill_flow, data.duration_hours)
    hydro_spill_penalty = zeros(size(hydro_spill_volume))
    hydro_terminal_value = zeros(length(data.hydros))
    for (hydro_index, hydro) in enumerate(data.hydros)
        hydro_spill_penalty[hydro_index, :] .=
            hydro.spill_penalty_usd_per_hm3 .* hydro_spill_volume[hydro_index, :]
        hydro_terminal_value[hydro_index] =
            hydro.terminal_water_value_usd_per_hm3 * hydro_storage[hydro_index, end]
    end

    return SystemDispatchResult(
        data.case_name,
        data.solver.name,
        solver_status,
        termination,
        string(primal_status(dispatch_model.model)),
        objective_value(dispatch_model.model),
        p_battery_charge,
        p_battery_discharge,
        battery_energy,
        battery_delta_soc_abs,
        p_renewable_used,
        p_renewable_curtailed,
        p_grid_import,
        p_grid_export,
        market_value,
        import_cost,
        export_revenue,
        battery_degradation_cost,
        curtailment_penalty,
        hydro_turbine_flow,
        hydro_spill_flow,
        hydro_power,
        hydro_storage,
        hydro_elevation,
        hydro_inflow_volume,
        hydro_turbine_volume,
        hydro_spill_volume,
        hydro_spill_penalty,
        hydro_terminal_value,
    )
end

function run_system_case(
    path::AbstractString;
    output_root::AbstractString = "outputs",
    run_timestamp = nothing,
    progress_path = nothing,
    solver_log_path = nothing,
)::SystemRunOutput
    emit_run_progress(progress_path, "preparing", "Leyendo y preparando los datos de la simulación en Julia.")
    resolved_path = resolve_system_case_path(path)
    document = read_system_case_document(resolved_path)
    if string(get(document, "schema_version", "")) == SYSTEM_SCHEMA_VERSION_V3
        return run_hydraulic_v3_system_case(
            document,
            resolved_path;
            output_root,
            run_timestamp,
            progress_path,
            solver_log_path,
        )
    end

    system_case = load_system_case(resolved_path)
    optimization_data = normalize_system_case(system_case)
    result = solve_system_dispatch(optimization_data; progress_path, solver_log_path)

    emit_run_progress(progress_path, "saving", "Guardando los resultados de la simulación.")
    return write_system_run_outputs(
        system_case,
        optimization_data,
        result;
        output_root,
        run_timestamp,
        source_identifiers = system_case_source_identifiers(resolved_path),
    )
end

function read_system_case_document(path::AbstractString)::Dict{String,Any}
    return try
        JSON3.read(read(path, String), Dict{String,Any})
    catch error
        throw(ArgumentError("system_case JSON could not be parsed: $(sprint(showerror, error))"))
    end
end

function run_hydraulic_v3_system_case(
    document::Dict{String,Any},
    source_path::AbstractString;
    output_root::AbstractString = "outputs",
    run_timestamp = nothing,
    progress_path = nothing,
    solver_log_path = nothing,
)::SystemRunOutput
    validate_hydraulic_v3_system_case_document(document)
    emit_run_progress(progress_path, "building", "Construyendo el modelo hidráulico de optimización en Julia.")
    case_name = required_string(document, "case_name")
    solver = load_solver_config(required_value(document, "solver"))
    if solver.name != "HiGHS"
        throw(ArgumentError("only HiGHS solver is supported; got $(solver.name)"))
    end

    network = required_dict(document, "hydraulic_network")
    periods = [to_string_key_dict(period) for period in required_vector(document, "time_series")]
    nodes = [to_string_key_dict(node) for node in required_vector(network, "nodes")]
    reaches = [to_string_key_dict(reach) for reach in required_vector(network, "reaches")]
    units = [to_string_key_dict(unit) for unit in required_vector(network, "units")]
    reservoirs = [node for node in nodes if required_string(node, "type") == "reservoir"]
    if isempty(reservoirs)
        throw(ArgumentError("hydraulic_network must contain at least one reservoir node"))
    end

    timestamps = [
        parse_required_datetime(required_value(period, "timestamp"), "time_series[$index].timestamp")
        for (index, period) in enumerate(periods)
    ]
    durations = [
        parse_required_float(required_value(period, "duration_hours"), "time_series[$index].duration_hours")
        for (index, period) in enumerate(periods)
    ]
    n_periods = length(periods)
    n_reservoirs = length(reservoirs)
    n_units = length(units)

    reservoir_ids = [required_string(reservoir, "id") for reservoir in reservoirs]
    reservoir_index_by_id = Dict(reservoir_id => index for (index, reservoir_id) in enumerate(reservoir_ids))

    storage_min = zeros(n_reservoirs)
    storage_max = zeros(n_reservoirs)
    initial_storage = zeros(n_reservoirs)
    terminal_condition = fill("none", n_reservoirs)
    terminal_storage_min = Union{Float64,Nothing}[nothing for _ in 1:n_reservoirs]
    terminal_water_value = zeros(n_reservoirs)
    reservoir_curves = Vector{Vector{Tuple{Float64,Float64}}}(undef, n_reservoirs)
    for (reservoir_index, reservoir) in enumerate(reservoirs)
        reservoir_id = reservoir_ids[reservoir_index]
        params = required_dict(reservoir, "reservoir")
        storage_min[reservoir_index] = parse_required_float(required_value(params, "storage_min_hm3"), "reservoir $(reservoir_id) storage_min_hm3")
        storage_max[reservoir_index] = parse_required_float(required_value(params, "storage_max_hm3"), "reservoir $(reservoir_id) storage_max_hm3")
        initial_storage[reservoir_index] = parse_required_float(required_value(params, "initial_storage_hm3"), "reservoir $(reservoir_id) initial_storage_hm3")
        terminal_condition[reservoir_index] = optional_string(params, "terminal_condition", "none")
        if terminal_condition[reservoir_index] == "min_terminal"
            terminal_storage_min[reservoir_index] = parse_required_float(
                required_value(params, "terminal_storage_min_hm3"),
                "reservoir $(reservoir_id) terminal_storage_min_hm3",
            )
        end
        terminal_water_value[reservoir_index] = parse_required_float(
            get(params, "terminal_water_value_usd_per_hm3", 0.0),
            "reservoir $(reservoir_id) terminal_water_value_usd_per_hm3",
        )
        reservoir_curves[reservoir_index] = hydraulic_v3_curve_tuples(
            required_vector(required_dict(reservoir, "curves"), "storage_elevation"),
            "storage_hm3",
            "elevation_masl",
        )
    end

    natural_inflow = zeros(n_reservoirs, n_periods)
    for (period_index, period) in enumerate(periods)
        period_inflows = to_string_key_dict(required_dict(period, "natural_inflow_m3s"))
        for (reservoir_index, reservoir_id) in enumerate(reservoir_ids)
            natural_inflow[reservoir_index, period_index] = parse_required_float(
                required_value(period_inflows, reservoir_id),
                "time_series[$period_index].natural_inflow_m3s[$reservoir_id]",
            )
        end
    end

    unit_ids = [required_string(unit, "id") for unit in units]

    n_reaches = length(reaches)
    reach_ids = [required_string(reach, "id") for reach in reaches]
    reach_source_reservoir = zeros(Int, n_reaches)
    reach_is_spillway = falses(n_reaches)
    reach_min_flow = zeros(n_reaches, n_periods)
    period_minimum_flows = [
        haskey(period, "minimum_flow_m3s") ? to_string_key_dict(required_dict(period, "minimum_flow_m3s")) : Dict{String,Any}()
        for period in periods
    ]
    for (reach_index, reach) in enumerate(reaches)
        reach_id = reach_ids[reach_index]
        from_node = required_string(reach, "from_node")
        reach_is_spillway[reach_index] = required_string(reach, "type") == "spillway"
        if haskey(reservoir_index_by_id, from_node)
            reach_source_reservoir[reach_index] = reservoir_index_by_id[from_node]
        end
        scalar_min = optional_float(get(reach, "flow_min_m3s", nothing), "reach $(reach_id) flow_min_m3s")
        for period_index in 1:n_periods
            series_value = get(period_minimum_flows[period_index], reach_id, nothing)
            if series_value !== nothing
                reach_min_flow[reach_index, period_index] = parse_required_float(
                    series_value,
                    "time_series[$period_index].minimum_flow_m3s[$reach_id]",
                )
            elseif scalar_min !== nothing
                reach_min_flow[reach_index, period_index] = scalar_min
            end
        end
    end

    model = Model(HiGHS.Optimizer)
    set_silent(model)
    for (name, value) in solver.options
        set_optimizer_attribute(model, name, value)
    end

    @variable(model, turbine_flow[1:n_units, 1:n_periods] >= 0)
    @variable(model, hydro_power[1:n_units, 1:n_periods] >= 0)
    @variable(model, spill_flow[1:n_reservoirs, 1:n_periods] >= 0)
    @variable(model, storage[1:n_reservoirs, 1:n_periods])
    # Each directed reach transports its own nonnegative flow. Units transport
    # water from their intake to their discharge; both participate in balances.
    @variable(model, reach_flow[1:n_reaches, 1:n_periods] >= 0)
    # Flows are period averages. Shift each departure interval in clock time,
    # then integrate its overlap with each receiving interval (hours * m3/s).
    starts = [Dates.value(timestamp - first(timestamps)) / 3_600_000 for timestamp in timestamps]
    reach_arrival = [AffExpr(0.0) for _ in 1:n_reaches, _ in 1:n_periods]
    for (r, reach) in enumerate(reaches)
        delay = Float64(get(reach, "travel_time_hours", 0.0))
        for (left, right, flow) in hydraulic_initial_arrivals(reach, first(timestamps))
            t = max(1, searchsortedlast(starts, left))
            while t <= n_periods && starts[t] < right
                overlap = max(0.0, min(right, starts[t] + durations[t]) - max(left, starts[t]))
                add_to_expression!(reach_arrival[r, t], flow * overlap / durations[t])
                t += 1
            end
        end
        if delay == 0
            for period in 1:n_periods
                add_to_expression!(reach_arrival[r, period], 1.0, reach_flow[r, period])
            end
            continue
        end
        first_destination = 1
        for source in 1:n_periods
            left = starts[source] + delay
            right = left + durations[source]
            while first_destination <= n_periods && starts[first_destination] + durations[first_destination] <= left
                first_destination += 1
            end
            destination = first_destination
            while destination <= n_periods && starts[destination] < right
                overlap = max(0.0, min(right, starts[destination] + durations[destination]) - max(left, starts[destination]))
                add_to_expression!(reach_arrival[r, destination], overlap / durations[destination], reach_flow[r, source])
                destination += 1
            end
        end
    end

    # Evaluate each source level once per boundary, sharing it across seepage reaches.
    source_levels = Dict{Tuple{Int,Int},Any}()
    for (reach_index, reach) in enumerate(reaches)
        behavior = get(reach, "flow_behavior", nothing)
        behavior === nothing && continue
        reservoir_index = reservoir_index_by_id[reach["from_node"]]
        curve = hydraulic_v3_curve_tuples(behavior["curve"], "elevation_masl", "flow_m3s")
        for period in 1:n_periods
            boundary = behavior["level_timing"] == "start" ? period - 1 : period
            level = get!(source_levels, (reservoir_index, boundary)) do
                volume = boundary == 0 ? initial_storage[reservoir_index] : storage[reservoir_index, boundary]
                hydraulic_curve_value(model, volume, reservoir_curves[reservoir_index])
            end
            flow = hydraulic_curve_value(model, level, curve)
            @constraint(model, reach_flow[reach_index, period] == flow)
        end
    end

    if haskey(document, "component_rules")
        rules = document["component_rules"]
        object_units = Dict(object["id"] => findfirst(==(object["unit_key"]), unit_ids) for object in rules["objects"] if haskey(object, "unit_key"))
        object_reservoirs = Dict(object["id"] => reservoir_index_by_id[object["node_key"]] for object in rules["objects"] if haskey(object, "node_key"))
        object_reaches = Dict(object["id"] => findfirst(==(object["reach_key"]), reach_ids) for object in rules["objects"] if haskey(object, "reach_key"))
        for row in rules["rows"]
            expression = AffExpr(Float64(row["constant"]))
            for term in row["terms"]
                variable, indices = if haskey(object_reaches, term["object_id"])
                    reach_flow, object_reaches
                elseif term["variable"] == "caudal"
                    turbine_flow, object_units
                elseif term["variable"] == "potencia"
                    hydro_power, object_units
                elseif term["variable"] == "almacenamiento"
                    storage, object_reservoirs
                else
                    spill_flow, object_reservoirs
                end
                add_to_expression!(expression, Float64(term["coefficient"]), variable[indices[term["object_id"]], term["period"] + 1])
            end
            if row["relation"] == "<="
                @constraint(model, expression <= 0)
            elseif row["relation"] == ">="
                @constraint(model, expression >= 0)
            else
                @constraint(model, expression == 0)
            end
        end
    end

    for (unit_index, unit) in enumerate(units)
        bounds = hydraulic_unit_bounds(unit)
        factor = get(unit, "power_per_flow_mw_per_m3s", nothing)
        points = factor === nothing ? hydraulic_v3_curve_tuples(unit["curves"]["flow_power"], "flow_m3s", "power_mw") : nothing
        for period_index in 1:n_periods
            flow = turbine_flow[unit_index, period_index]
            power = hydro_power[unit_index, period_index]
            set_lower_bound(flow, bounds.flow_min)
            isfinite(bounds.flow_max) && set_upper_bound(flow, bounds.flow_max)
            isfinite(bounds.power_max) && set_upper_bound(power, bounds.power_max)
            generation = factor === nothing ? hydraulic_curve_value(model, flow, points) : factor * flow
            @constraint(model, power == generation)
        end
    end

    for node in nodes
        node_id = node["id"]
        incoming = findall(r -> r["to_node"] == node_id, reaches)
        outgoing = findall(r -> r["from_node"] == node_id, reaches)
        intakes = findall(u -> u["intake_node"] == node_id, units)
        discharges = findall(u -> u["discharge_node"] == node_id, units)
        spillways = filter(r -> reach_is_spillway[r], outgoing)
        for period_index in 1:n_periods
            received = sum(reach_arrival[r, period_index] for r in incoming; init=AffExpr(0.0)) +
                       sum(turbine_flow[u, period_index] for u in discharges; init=AffExpr(0.0))
            sent = sum(reach_flow[r, period_index] for r in outgoing; init=AffExpr(0.0)) +
                   sum(turbine_flow[u, period_index] for u in intakes; init=AffExpr(0.0))
            inflow = Float64(get(periods[period_index]["natural_inflow_m3s"], node_id, 0.0))
            if node["type"] == "reservoir"
                reservoir_index = reservoir_index_by_id[node_id]
                previous_storage = period_index == 1 ? initial_storage[reservoir_index] : storage[reservoir_index, period_index - 1]
                if !isempty(spillways)
                    @constraint(model, spill_flow[reservoir_index, period_index] == sum(reach_flow[r, period_index] for r in spillways))
                else
                    # Preserve the implicit external spill outlet when no
                    # explicit spillway is drawn. Never count a spill twice.
                    sent += spill_flow[reservoir_index, period_index]
                end
                @constraint(model, storage[reservoir_index, period_index] == previous_storage +
                    (inflow + received - sent) * durations[period_index] * HM3_PER_M3S_HOUR)
                @constraint(model, storage[reservoir_index, period_index] >= storage_min[reservoir_index])
                @constraint(model, storage[reservoir_index, period_index] <= storage_max[reservoir_index])
            elseif isempty(outgoing) && isempty(intakes)
                # A terminal junction is an external outlet with no storage.
                @constraint(model, received + inflow >= 0)
            else
                @constraint(model, received + inflow == sent)
            end
        end
    end
    for reservoir_index in 1:n_reservoirs
        if terminal_condition[reservoir_index] == "equal_initial"
            @constraint(model, storage[reservoir_index, n_periods] == initial_storage[reservoir_index])
        elseif terminal_condition[reservoir_index] == "min_terminal"
            @constraint(model, storage[reservoir_index, n_periods] >= terminal_storage_min[reservoir_index])
        end
    end

    for reach_index in 1:n_reaches, period_index in 1:n_periods
        @constraint(model, reach_flow[reach_index, period_index] >= reach_min_flow[reach_index, period_index])
    end

    market_value_objective = get(document, "hydraulic_objective", "energy") == "market_value"
    generation_weights = market_value_objective ?
        [hydraulic_plant_price(period, unit["plant_id"]) for unit in units, period in periods] : ones(n_units, n_periods)
    @objective(
        model,
        Max,
        sum(generation_weights[unit_index, period_index] * hydro_power[unit_index, period_index] * durations[period_index] for unit_index in 1:n_units, period_index in 1:n_periods) +
        sum(terminal_water_value[reservoir_index] * storage[reservoir_index, n_periods] for reservoir_index in 1:n_reservoirs) -
        sum(
            something(get(reaches[reach_index], "spill_penalty_usd_per_hm3", nothing), 0.0) *
            reach_flow[reach_index, period_index] *
            durations[period_index] * HM3_PER_M3S_HOUR
            for reach_index in 1:n_reaches, period_index in 1:n_periods
        ),
    )
    optimize_with_progress!(model; progress_path, solver_log_path)

    termination = string(termination_status(model))
    solver_status = raw_solver_status(model, termination)
    if !has_values(model)
        throw(NoPrimalSolution(termination, string(primal_status(model))))
    end

    turbine_values = value.(turbine_flow)
    power_values = value.(hydro_power)
    spill_values = value.(spill_flow)
    storage_values = value.(storage)
    elevation_values = zeros(n_reservoirs, n_periods)
    for reservoir_index in 1:n_reservoirs, period_index in 1:n_periods
        elevation_values[reservoir_index, period_index] = hydraulic_v3_interpolate(
            reservoir_curves[reservoir_index],
            storage_values[reservoir_index, period_index],
        )
    end
    inflow_volume = hydraulic_v3_volume_matrix(natural_inflow, durations)
    turbine_volume = hydraulic_v3_volume_matrix(turbine_values, durations)
    spill_volume = hydraulic_v3_volume_matrix(spill_values, durations)
    spill_penalty_volume = zeros(n_reservoirs, n_periods)
    for reach_index in 1:n_reaches
        reservoir_index = reach_source_reservoir[reach_index]
        if reservoir_index != 0 && reach_is_spillway[reach_index]
            spill_penalty_volume[reservoir_index, :] .+=
                something(get(reaches[reach_index], "spill_penalty_usd_per_hm3", nothing), 0.0) .* value.(reach_flow[reach_index, :]) .* durations .* HM3_PER_M3S_HOUR
        end
    end
    terminal_value = [
        terminal_water_value[reservoir_index] * storage_values[reservoir_index, n_periods]
        for reservoir_index in 1:n_reservoirs
    ]

    result = SystemDispatchResult(
        case_name,
        solver.name,
        solver_status,
        termination,
        string(primal_status(model)),
        objective_value(model),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        zeros(n_periods),
        zeros(n_periods),
        zeros(n_periods),
        zeros(0, n_periods),
        zeros(0, n_periods),
        turbine_values,
        spill_values,
        power_values,
        storage_values,
        elevation_values,
        inflow_volume,
        turbine_volume,
        spill_volume,
        spill_penalty_volume,
        terminal_value,
    )

    emit_run_progress(progress_path, "saving", "Guardando los resultados de la simulación.")
    return write_hydraulic_v3_run_outputs(
        document,
        timestamps,
        durations,
        reservoir_ids,
        unit_ids,
        natural_inflow,
        result;
        output_root,
        run_timestamp,
        source_identifiers = system_case_source_identifiers(source_path),
        reach_ids = reach_ids,
        reach_values = value.(reach_flow),
        reach_arrivals = value.(reach_arrival),
    )
end

function hydraulic_plant_price(period, plant_id)::Float64
    return Float64(haskey(period, "plant_price_usd_per_mwh") ? period["plant_price_usd_per_mwh"][plant_id] : period["price_usd_per_mwh"])
end

function write_hydraulic_v3_run_outputs(
    document::Dict{String,Any},
    timestamps::Vector{DateTime},
    durations::Vector{Float64},
    reservoir_ids::Vector{String},
    unit_ids::Vector{String},
    natural_inflow::Matrix{Float64},
    result::SystemDispatchResult;
    output_root::AbstractString = "outputs",
    run_timestamp = nothing,
    source_identifiers = Dict{String,Any}(),
    reach_ids::Vector{String} = String[],
    reach_values::Matrix{Float64} = zeros(0, length(timestamps)),
    reach_arrivals::Matrix{Float64} = reach_values,
)::SystemRunOutput
    run_timestamp_id = format_run_timestamp(run_timestamp)
    case_output_root = joinpath(output_root, result.case_name)
    output_dir, resolved_run_timestamp = unique_run_output_dir(case_output_root, run_timestamp_id)
    mkpath(output_dir)

    dispatch_path = joinpath(output_dir, "dispatch.csv")
    asset_dispatch_path = joinpath(output_dir, "asset_dispatch.csv")
    summary_path = joinpath(output_dir, "summary.json")
    system_case_resolved_path = joinpath(output_dir, "system_case_resolved.json")
    model_metadata_path = joinpath(output_dir, "model_metadata.json")

    dispatch = hydraulic_v3_dispatch_dataframe(timestamps, durations, natural_inflow, result)
    market_value_objective = get(document, "hydraulic_objective", "energy") == "market_value"
    unit_plants = Dict(unit["id"] => unit["plant_id"] for unit in document["hydraulic_network"]["units"])
    if market_value_objective
        if all(!haskey(period, "plant_price_usd_per_mwh") for period in document["time_series"])
            dispatch.price_usd_per_mwh = [Float64(period["price_usd_per_mwh"]) for period in document["time_series"]]
        end
        dispatch.hydro_revenue_usd = [sum(hydraulic_plant_price(period, unit_plants[id]) * result.hydro_power_mw[u, t] * durations[t]
            for (u, id) in enumerate(unit_ids)) for (t, period) in enumerate(document["time_series"])]
    end
    CSV.write(dispatch_path, dispatch)
    assets = hydraulic_v3_asset_dispatch_dataframe(timestamps, durations, reservoir_ids, unit_ids, natural_inflow, result)
    if market_value_objective
        periods_by_timestamp = Dict(string(timestamp) => period for (timestamp, period) in zip(timestamps, document["time_series"]))
        assets.price_usd_per_mwh = Union{Missing,Float64}[row.asset_type == "hydraulic_unit" ?
            hydraulic_plant_price(periods_by_timestamp[string(row.timestamp)], unit_plants[row.asset_id]) : missing for row in eachrow(assets)]
        assets.hydro_revenue_usd = [ismissing(row.price_usd_per_mwh) ? 0.0 : row.price_usd_per_mwh * row.hydro_power_mw * row.duration_hours for row in eachrow(assets)]
    end
    assets.hydraulic_flow_m3s = zeros(nrow(assets))
    assets.hydraulic_arrival_flow_m3s = zeros(nrow(assets))
    assets.hydraulic_arrival_volume_hm3 = zeros(nrow(assets))
    assets.hydraulic_in_transit_hm3 = zeros(nrow(assets))
    transport = hydraulic_transit_summary(document["hydraulic_network"]["reaches"], timestamps, durations, reach_values)
    in_transit = [transport[id]["initial_volume_hm3"] for id in reach_ids]
    for period in eachindex(timestamps), (reach_index, reach_id) in enumerate(reach_ids)
        arrival_volume = reach_arrivals[reach_index, period] * durations[period] * HM3_PER_M3S_HOUR
        in_transit[reach_index] += reach_values[reach_index, period] * durations[period] * HM3_PER_M3S_HOUR - arrival_volume
        row = Dict{Symbol,Any}(name => 0.0 for name in propertynames(assets))
        market_value_objective && (row[:price_usd_per_mwh] = missing)
        merge!(row, Dict(:timestamp => string(timestamps[period]), :duration_hours => durations[period],
                        :asset_id => reach_id, :asset_type => "hydraulic_reach",
                        :hydraulic_flow_m3s => reach_values[reach_index, period],
                        :hydraulic_arrival_flow_m3s => reach_arrivals[reach_index, period],
                        :hydraulic_arrival_volume_hm3 => arrival_volume,
                        :hydraulic_in_transit_hm3 => max(0.0, in_transit[reach_index])))
        push!(assets, row)
    end
    CSV.write(asset_dispatch_path, assets)
    summary = hydraulic_v3_summary_dict(result, durations, reservoir_ids, unit_ids, resolved_run_timestamp, source_identifiers)
    summary["hydraulic_objective"] = get(document, "hydraulic_objective", "energy")
    if market_value_objective
        summary["hydraulic_v3_totals"]["total_revenue_usd"] = sum(dispatch.hydro_revenue_usd)
    end
    summary["hydraulic_transport"] = transport
    write_json_file(summary_path, summary)
    write_json_file(system_case_resolved_path, document)
    metadata = hydraulic_v3_metadata_dict(reservoir_ids, unit_ids, length(timestamps))
    metadata["hydraulic_reach_ids"] = reach_ids
    metadata["active_constraint_flags"]["hydraulic_junction_balance"] = true
    metadata["active_constraint_flags"]["hydraulic_reach_flow"] = true
    metadata["active_constraint_flags"]["hydraulic_travel_time"] = any(item["travel_time_hours"] > 0 for item in values(transport))
    metadata["hydraulic_transport"] = Dict("method" => "interval_overlap", "flow_semantics" => "piecewise_constant_period_average", "terminal_state" => "summary.hydraulic_transport")
    metadata["hydraulic_reach_behaviors"] = Dict(
        reach["id"] => Dict("kind" => reach["flow_behavior"]["kind"],
                            "level_timing" => reach["flow_behavior"]["level_timing"],
                            "source_node" => reach["from_node"])
        for reach in document["hydraulic_network"]["reaches"] if get(reach, "flow_behavior", nothing) !== nothing
    )
    metadata["active_constraint_flags"]["hydraulic_reach_seepage"] = !isempty(metadata["hydraulic_reach_behaviors"])
    units = document["hydraulic_network"]["units"]
    power_curve_sizes = [length(unit["curves"]["flow_power"]) for unit in units if haskey(unit["curves"], "flow_power")]
    metadata["active_constraint_flags"]["hydraulic_unit_linear_flow_power"] = any(u -> haskey(u, "power_per_flow_mw_per_m3s"), units) || any(==(2), power_curve_sizes)
    metadata["active_constraint_flags"]["hydraulic_unit_piecewise_flow_power"] = any(>(2), power_curve_sizes)
    write_json_file(model_metadata_path, metadata)

    return SystemRunOutput(
        result.case_name,
        resolved_run_timestamp,
        output_dir,
        dispatch_path,
        asset_dispatch_path,
        summary_path,
        system_case_resolved_path,
        model_metadata_path,
        result,
    )
end

function hydraulic_v3_curve_tuples(points, x_key::AbstractString, y_key::AbstractString)::Vector{Tuple{Float64,Float64}}
    return [
        (
            parse_required_float(required_value(to_string_key_dict(point), x_key), "$(x_key)"),
            parse_required_float(required_value(to_string_key_dict(point), y_key), "$(y_key)"),
        )
        for point in points
    ]
end

function hydraulic_v3_unit_source_reservoir(
    unit::Dict{String,Any},
    reaches::Vector{Dict{String,Any}},
    node_type_by_id::Dict{String,String},
)::String
    unit_id = required_string(unit, "id")
    intake_node = required_string(unit, "intake_node")
    if get(node_type_by_id, intake_node, "") == "reservoir"
        return intake_node
    end
    for reach in reaches
        from_node = required_string(reach, "from_node")
        to_node = required_string(reach, "to_node")
        if to_node == intake_node && get(node_type_by_id, from_node, "") == "reservoir"
            return from_node
        end
    end
    throw(ArgumentError("unit $(unit_id) intake_node $(intake_node) must be fed by one reservoir reach"))
end

function hydraulic_v3_interpolate(points::Vector{Tuple{Float64,Float64}}, x::Float64)::Float64
    if x <= points[1][1]
        return points[1][2]
    end
    for index in 1:(length(points) - 1)
        x0, y0 = points[index]
        x1, y1 = points[index + 1]
        if x <= x1
            return y0 + (x - x0) * (y1 - y0) / (x1 - x0)
        end
    end
    return points[end][2]
end

function hydraulic_v3_volume_matrix(flow_m3s::Matrix{Float64}, duration_hours::Vector{Float64})::Matrix{Float64}
    volume = zeros(size(flow_m3s))
    for period in eachindex(duration_hours)
        volume[:, period] .= flow_m3s[:, period] .* duration_hours[period] .* HM3_PER_M3S_HOUR
    end
    return volume
end

function hydraulic_v3_dispatch_dataframe(
    timestamps::Vector{DateTime},
    durations::Vector{Float64},
    natural_inflow::Matrix{Float64},
    result::SystemDispatchResult,
)::DataFrame
    n_periods = length(timestamps)
    return DataFrame(
        timestamp = [string(timestamp) for timestamp in timestamps],
        duration_hours = durations,
        total_hydro_power_mw = [sum(result.hydro_power_mw[:, period]) for period in 1:n_periods],
        total_hydro_inflow_m3s = [sum(natural_inflow[:, period]) for period in 1:n_periods],
        total_hydro_turbine_flow_m3s = [sum(result.hydro_turbine_flow_m3s[:, period]) for period in 1:n_periods],
        total_hydro_spill_flow_m3s = [sum(result.hydro_spill_flow_m3s[:, period]) for period in 1:n_periods],
        total_hydro_storage_hm3 = [sum(result.hydro_storage_hm3[:, period]) for period in 1:n_periods],
        total_hydro_reservoir_elevation_masl = [sum(result.hydro_reservoir_elevation_masl[:, period]) for period in 1:n_periods],
        total_hydro_terminal_water_value_usd = [
            period == n_periods ? sum(result.hydro_terminal_water_value_usd) : 0.0
            for period in 1:n_periods
        ],
    )
end

function hydraulic_v3_asset_dispatch_dataframe(
    timestamps::Vector{DateTime},
    durations::Vector{Float64},
    reservoir_ids::Vector{String},
    unit_ids::Vector{String},
    natural_inflow::Matrix{Float64},
    result::SystemDispatchResult,
)::DataFrame
    timestamp = String[]
    duration_hours = Float64[]
    asset_id = String[]
    asset_type = String[]
    hydro_power_mw = Float64[]
    hydro_inflow_m3s = Float64[]
    hydro_turbine_flow_m3s = Float64[]
    hydro_spill_flow_m3s = Float64[]
    hydro_inflow_volume_hm3 = Float64[]
    hydro_turbine_volume_hm3 = Float64[]
    hydro_spill_volume_hm3 = Float64[]
    hydro_storage_hm3 = Float64[]
    hydro_reservoir_elevation_masl = Float64[]
    hydro_terminal_water_value_usd = Float64[]

    for period in eachindex(timestamps)
        for (unit_index, unit_id) in enumerate(unit_ids)
            push!(timestamp, string(timestamps[period]))
            push!(duration_hours, durations[period])
            push!(asset_id, unit_id)
            push!(asset_type, "hydraulic_unit")
            push!(hydro_power_mw, result.hydro_power_mw[unit_index, period])
            push!(hydro_inflow_m3s, 0.0)
            push!(hydro_turbine_flow_m3s, result.hydro_turbine_flow_m3s[unit_index, period])
            push!(hydro_spill_flow_m3s, 0.0)
            push!(hydro_inflow_volume_hm3, 0.0)
            push!(hydro_turbine_volume_hm3, result.hydro_turbine_volume_hm3[unit_index, period])
            push!(hydro_spill_volume_hm3, 0.0)
            push!(hydro_storage_hm3, 0.0)
            push!(hydro_reservoir_elevation_masl, 0.0)
            push!(hydro_terminal_water_value_usd, 0.0)
        end
        for (reservoir_index, reservoir_id) in enumerate(reservoir_ids)
            push!(timestamp, string(timestamps[period]))
            push!(duration_hours, durations[period])
            push!(asset_id, reservoir_id)
            push!(asset_type, "hydraulic_reservoir")
            push!(hydro_power_mw, 0.0)
            push!(hydro_inflow_m3s, natural_inflow[reservoir_index, period])
            push!(hydro_turbine_flow_m3s, 0.0)
            push!(hydro_spill_flow_m3s, result.hydro_spill_flow_m3s[reservoir_index, period])
            push!(hydro_inflow_volume_hm3, result.hydro_inflow_volume_hm3[reservoir_index, period])
            push!(hydro_turbine_volume_hm3, 0.0)
            push!(hydro_spill_volume_hm3, result.hydro_spill_volume_hm3[reservoir_index, period])
            push!(hydro_storage_hm3, result.hydro_storage_hm3[reservoir_index, period])
            push!(hydro_reservoir_elevation_masl, result.hydro_reservoir_elevation_masl[reservoir_index, period])
            push!(
                hydro_terminal_water_value_usd,
                period == length(timestamps) ? result.hydro_terminal_water_value_usd[reservoir_index] : 0.0,
            )
        end
    end

    return DataFrame(
        timestamp = timestamp,
        duration_hours = duration_hours,
        asset_id = asset_id,
        asset_type = asset_type,
        hydro_power_mw = hydro_power_mw,
        hydro_inflow_m3s = hydro_inflow_m3s,
        hydro_turbine_flow_m3s = hydro_turbine_flow_m3s,
        hydro_spill_flow_m3s = hydro_spill_flow_m3s,
        hydro_inflow_volume_hm3 = hydro_inflow_volume_hm3,
        hydro_turbine_volume_hm3 = hydro_turbine_volume_hm3,
        hydro_spill_volume_hm3 = hydro_spill_volume_hm3,
        hydro_storage_hm3 = hydro_storage_hm3,
        hydro_reservoir_elevation_masl = hydro_reservoir_elevation_masl,
        hydro_terminal_water_value_usd = hydro_terminal_water_value_usd,
    )
end

function hydraulic_v3_summary_dict(
    result::SystemDispatchResult,
    durations::Vector{Float64},
    reservoir_ids::Vector{String},
    unit_ids::Vector{String},
    run_timestamp::String,
    source_identifiers::Dict{String,Any},
)::Dict{String,Any}
    n_periods = size(result.hydro_power_mw, 2)
    total_generation_mwh = sum(
        result.hydro_power_mw[unit_index, period_index] * durations[period_index]
        for unit_index in axes(result.hydro_power_mw, 1), period_index in 1:n_periods
    )
    return Dict{String,Any}(
        "case_name" => result.case_name,
        "schema_version" => SYSTEM_SCHEMA_VERSION_V3,
        "solver_name" => result.solver_name,
        "solver_status" => result.solver_status,
        "termination_status" => result.termination_status,
        "primal_status" => result.primal_status,
        "objective_value_usd" => result.objective_value_usd,
        "run_timestamp" => run_timestamp,
        "source" => source_identifiers,
        "hydraulic_v3_totals" => Dict{String,Any}(
            "total_generation_mwh" => total_generation_mwh,
            "total_turbine_volume_hm3" => sum(result.hydro_turbine_volume_hm3),
            "total_spill_volume_hm3" => sum(result.hydro_spill_volume_hm3),
            "total_spill_penalty_usd" => sum(result.hydro_spill_penalty_usd),
            "terminal_water_value_usd" => sum(result.hydro_terminal_water_value_usd),
            "final_storage_hm3" => sum(result.hydro_storage_hm3[:, n_periods]),
        ),
        "hydraulic_v3_by_unit" => Dict{String,Any}(
            unit_id => Dict{String,Any}(
                "total_generation_mwh" => sum(
                    result.hydro_power_mw[unit_index, period_index] * durations[period_index]
                    for period_index in 1:n_periods
                ),
                "total_turbine_volume_hm3" => sum(result.hydro_turbine_volume_hm3[unit_index, :]),
            )
            for (unit_index, unit_id) in enumerate(unit_ids)
        ),
        "hydraulic_v3_by_reservoir" => Dict{String,Any}(
            reservoir_id => Dict{String,Any}(
                "final_storage_hm3" => result.hydro_storage_hm3[reservoir_index, n_periods],
                "final_reservoir_elevation_masl" => result.hydro_reservoir_elevation_masl[reservoir_index, n_periods],
                "terminal_water_value_usd" => result.hydro_terminal_water_value_usd[reservoir_index],
            )
            for (reservoir_index, reservoir_id) in enumerate(reservoir_ids)
        ),
    )
end

function hydraulic_v3_metadata_dict(
    reservoir_ids::Vector{String},
    unit_ids::Vector{String},
    period_count::Int,
)::Dict{String,Any}
    return Dict{String,Any}(
        "model_name" => "hydraulic_network_dispatch",
        "schema_version" => SYSTEM_SCHEMA_VERSION_V3,
        "number_of_periods" => period_count,
        "hydraulic_reservoir_ids" => reservoir_ids,
        "hydraulic_unit_ids" => unit_ids,
        "active_constraint_flags" => Dict{String,Any}(
            "hydraulic_storage_balance" => true,
            "hydraulic_unit_linear_flow_power" => true,
            "hydraulic_reservoir_elevation_reporting" => true,
        ),
        "hydraulic_unit_conventions" => Dict{String,Any}(
            "power" => "MW",
            "flow" => "m3/s",
            "storage" => "hm3",
            "elevation" => "masl",
            "duration" => "hours",
        ),
    )
end

function write_system_run_outputs(
    system_case::SystemGraphData,
    data::SystemOptimizationData,
    result::SystemDispatchResult;
    output_root::AbstractString = "outputs",
    run_timestamp = nothing,
    source_identifiers = Dict{String,Any}(),
)::SystemRunOutput
    run_timestamp_id = format_run_timestamp(run_timestamp)
    case_output_root = joinpath(output_root, data.case_name)
    output_dir, resolved_run_timestamp = unique_run_output_dir(case_output_root, run_timestamp_id)
    mkpath(output_dir)

    dispatch_path = joinpath(output_dir, "dispatch.csv")
    asset_dispatch_path = joinpath(output_dir, "asset_dispatch.csv")
    summary_path = joinpath(output_dir, "summary.json")
    system_case_resolved_path = joinpath(output_dir, "system_case_resolved.json")
    model_metadata_path = joinpath(output_dir, "model_metadata.json")

    CSV.write(dispatch_path, system_dispatch_dataframe(data, result))
    CSV.write(asset_dispatch_path, system_asset_dispatch_dataframe(data, result))
    write_json_file(summary_path, system_summary_dict(data, result, resolved_run_timestamp, source_identifiers))
    write_json_file(system_case_resolved_path, system_case_dict(system_case))
    write_json_file(model_metadata_path, system_model_metadata_dict(data))

    return SystemRunOutput(
        data.case_name,
        resolved_run_timestamp,
        output_dir,
        dispatch_path,
        asset_dispatch_path,
        summary_path,
        system_case_resolved_path,
        model_metadata_path,
        result,
    )
end

function resolve_system_case_path(path::AbstractString)::String
    return isdir(path) ? joinpath(path, "system_case.json") : String(path)
end

function parse_system_nodes(nodes)::Vector{SystemNode}
    parsed_nodes = SystemNode[]
    for (index, node) in enumerate(nodes)
        try
            node_dict = to_string_key_dict(node)
            id = required_string(node_dict, "id")
            type = required_string(node_dict, "type")
            attributes = Dict{String,Any}(
                string(key) => value for (key, value) in pairs(node_dict) if !(string(key) in ("id", "type"))
            )
            push!(parsed_nodes, SystemNode(id, type, attributes))
        catch error
            throw(ArgumentError("nodes[$index] is invalid: $(sprint(showerror, error))"))
        end
    end

    return parsed_nodes
end

function parse_system_edges(edges)::Vector{SystemEdge}
    parsed_edges = SystemEdge[]
    supported_fields = Set(["from", "to"])

    for (index, edge) in enumerate(edges)
        try
            edge_dict = to_string_key_dict(edge)
            unsupported_fields = setdiff(Set(keys(edge_dict)), supported_fields)
            if !isempty(unsupported_fields)
                field = first(sort(collect(unsupported_fields)))
                throw(ArgumentError(
                    "edges[$index] field $field is not supported; edges are logical connectivity only",
                ))
            end

            push!(parsed_edges, SystemEdge(
                required_string(edge_dict, "from"),
                required_string(edge_dict, "to"),
            ))
        catch error
            if error isa ArgumentError
                rethrow()
            end
            throw(ArgumentError("edges[$index] is invalid: $(sprint(showerror, error))"))
        end
    end

    return parsed_edges
end

function parse_system_periods(periods)::Vector{SystemPeriodData}
    parsed_periods = SystemPeriodData[]

    for (index, period) in enumerate(periods)
        try
            period_dict = to_string_key_dict(period)
            renewable_values = Dict{String,Float64}()
            raw_renewable_values = get(period_dict, "renewable_available_power_mw", Dict{String,Any}())
            for (asset_id, value) in pairs(to_string_key_dict(raw_renewable_values))
                renewable_values[string(asset_id)] = parse_required_float(
                    value,
                    "time_series[$index].renewable_available_power_mw[$asset_id]",
                )
            end

            load_values = Dict{String,Float64}()
            raw_load_values = get(period_dict, "load_demand_mw", Dict{String,Any}())
            for (asset_id, value) in pairs(to_string_key_dict(raw_load_values))
                load_values[string(asset_id)] = parse_required_float(
                    value,
                    "time_series[$index].load_demand_mw[$asset_id]",
                )
            end

            hydro_values = Dict{String,Float64}()
            raw_hydro_values = get(period_dict, "hydro_inflow_m3s", Dict{String,Any}())
            for (asset_id, value) in pairs(to_string_key_dict(raw_hydro_values))
                hydro_values[string(asset_id)] = parse_required_float(
                    value,
                    "time_series[$index].hydro_inflow_m3s[$asset_id]",
                )
            end

            legacy_price, import_price, export_price, uses_separate_prices = parse_system_period_prices(
                period_dict,
                index,
            )

            push!(parsed_periods, SystemPeriodData(
                parse_required_datetime(required_value(period_dict, "timestamp"), "time_series[$index].timestamp"),
                legacy_price,
                import_price,
                export_price,
                uses_separate_prices,
                parse_required_float(required_value(period_dict, "duration_hours"), "time_series[$index].duration_hours"),
                renewable_values,
                load_values,
                hydro_values,
            ))
        catch error
            throw(ArgumentError("time_series[$index] is invalid: $(sprint(showerror, error))"))
        end
    end

    return parsed_periods
end

function parse_system_period_prices(period_dict::Dict{String,Any}, index::Int)
    has_legacy_price = haskey(period_dict, "price_usd_per_mwh") && period_dict["price_usd_per_mwh"] !== nothing
    has_import_price =
        haskey(period_dict, "import_price_usd_per_mwh") && period_dict["import_price_usd_per_mwh"] !== nothing
    has_export_price =
        haskey(period_dict, "export_price_usd_per_mwh") && period_dict["export_price_usd_per_mwh"] !== nothing

    if has_import_price != has_export_price
        throw(ArgumentError(
            "time_series[$index] must provide both import_price_usd_per_mwh and export_price_usd_per_mwh when using separate prices",
        ))
    end

    if has_import_price
        legacy_price = has_legacy_price ?
                       parse_required_float(period_dict["price_usd_per_mwh"], "time_series[$index].price_usd_per_mwh") :
                       nothing
        import_price = parse_required_float(
            period_dict["import_price_usd_per_mwh"],
            "time_series[$index].import_price_usd_per_mwh",
        )
        export_price = parse_required_float(
            period_dict["export_price_usd_per_mwh"],
            "time_series[$index].export_price_usd_per_mwh",
        )
        return legacy_price, import_price, export_price, true
    end

    legacy_price = parse_required_float(
        required_value(period_dict, "price_usd_per_mwh"),
        "time_series[$index].price_usd_per_mwh",
    )
    return legacy_price, legacy_price, legacy_price, false
end

function validate_system_connectivity(system_case::SystemGraphData, bus_id::String)
    adjacency = Dict{String,Vector{String}}(node.id => String[] for node in system_case.nodes)
    for edge in system_case.edges
        push!(adjacency[edge.from], edge.to)
        push!(adjacency[edge.to], edge.from)
    end

    seen = Set([bus_id])
    queue = [bus_id]
    while !isempty(queue)
        current = popfirst!(queue)
        for neighbor in adjacency[current]
            if !(neighbor in seen)
                push!(seen, neighbor)
                push!(queue, neighbor)
            end
        end
    end

    for node in system_case.nodes
        if !(node.type in SYSTEM_BUS_NODE_TYPES) && !(node.id in seen)
            throw(ArgumentError("asset node $(node.id) is disconnected from bus $(bus_id)"))
        end
    end
end

function validate_system_asset_time_series(system_case::SystemGraphData)
    renewable_ids = [node.id for node in system_case.nodes if node.type == "renewable"]
    load_ids = [node.id for node in system_case.nodes if node.type == "load"]
    hydro_ids = [node.id for node in system_case.nodes if node.type == "hydro"]

    for (period_index, period) in enumerate(system_case.time_series)
        for renewable_id in renewable_ids
            validate_required_nonnegative_series_value(
                period.renewable_available_power_mw,
                "renewable_available_power_mw",
                renewable_id,
                period_index,
            )
        end
        for load_id in load_ids
            validate_required_nonnegative_series_value(
                period.load_demand_mw,
                "load_demand_mw",
                load_id,
                period_index,
            )
        end
        for hydro_id in hydro_ids
            validate_required_nonnegative_series_value(
                period.hydro_inflow_m3s,
                "hydro_inflow_m3s",
                hydro_id,
                period_index,
            )
        end
    end
end

function validate_required_nonnegative_series_value(
    values::Dict{String,Float64},
    field_name::AbstractString,
    asset_id::AbstractString,
    period_index::Int,
)
    if !haskey(values, asset_id)
        throw(ArgumentError("$field_name for asset $asset_id is required at time_series[$period_index]"))
    end

    value = values[asset_id]
    if !isfinite(value) || value < 0
        throw(ArgumentError("$field_name[$asset_id] at time_series[$period_index] must be nonnegative; got $value"))
    end
end

function validate_system_time_series(periods::Vector{SystemPeriodData})
    if isempty(periods)
        throw(ArgumentError("time_series must contain at least one period"))
    end

    for index in 2:length(periods)
        if !(periods[index - 1].timestamp < periods[index].timestamp)
            throw(ArgumentError(
                "timestamps must be strictly increasing; timestamp[$(index - 1)]=$(periods[index - 1].timestamp), timestamp[$index]=$(periods[index].timestamp)",
            ))
        end
    end

    for (index, period) in enumerate(periods)
        if period.price_usd_per_mwh !== nothing && !isfinite(period.price_usd_per_mwh)
            throw(ArgumentError("price_usd_per_mwh[$index] must be finite; got $(period.price_usd_per_mwh)"))
        end
        if !period.uses_separate_prices && period.price_usd_per_mwh === nothing
            throw(ArgumentError("price_usd_per_mwh[$index] is required when separate prices are not provided"))
        end
        if !isfinite(period.import_price_usd_per_mwh)
            throw(ArgumentError(
                "import_price_usd_per_mwh[$index] must be finite; got $(period.import_price_usd_per_mwh)",
            ))
        end
        if !isfinite(period.export_price_usd_per_mwh)
            throw(ArgumentError(
                "export_price_usd_per_mwh[$index] must be finite; got $(period.export_price_usd_per_mwh)",
            ))
        end
        if !isfinite(period.duration_hours) || !(period.duration_hours > 0)
            throw(ArgumentError("duration_hours[$index] must be positive; got $(period.duration_hours)"))
        end
    end
end

function validate_system_battery(id::String, bess::BESSParameters, constraints::ConstraintConfig)
    try
        validate_case_data(CaseData(
            "battery_$id",
            bess,
            TimeSeriesData([DateTime("2026-01-01T00:00:00")], [0.0], [1.0]),
            constraints,
            SolverConfig("HiGHS", Dict{String,Any}()),
            HorizonConfig("full_horizon", nothing, nothing, nothing, nothing),
        ))
    catch error
        throw(ArgumentError("battery $id $(plain_error_message(error))"))
    end
end

function system_grid_import_bounds(data::SystemOptimizationData)::Vector{Float64}
    derived_bound = derived_system_grid_bound(data)
    return [
        grid.import_power_max_mw === nothing ? derived_bound : grid.import_power_max_mw
        for grid in data.grids
    ]
end

function system_grid_export_bounds(data::SystemOptimizationData)::Vector{Float64}
    derived_bound = derived_system_grid_bound(data)
    return [
        grid.export_power_max_mw === nothing ? derived_bound : grid.export_power_max_mw
        for grid in data.grids
    ]
end

function derived_system_grid_bound(data::SystemOptimizationData)::Float64
    battery_power = sum(
        battery.parameters.charge_power_max_mw + battery.parameters.discharge_power_max_mw for battery in data.batteries
    )
    renewable_power = isempty(data.renewable_available_power_mw) ? 0.0 : maximum(data.renewable_available_power_mw)
    load_power = isempty(data.load_demand_mw) ? 0.0 : maximum(data.load_demand_mw)
    hydro_power = sum(
        hydro_power_upper_bound(hydro) for hydro in data.hydros;
        init = 0.0,
    )

    return max(1.0, battery_power + renewable_power + load_power + hydro_power)
end

function realized_system_delta_soc_abs(data::SystemOptimizationData, battery_energy_mwh::Matrix{Float64})::Matrix{Float64}
    delta_soc_abs = zeros(size(battery_energy_mwh))
    for (battery_index, battery_asset) in enumerate(data.batteries)
        previous_energy_mwh = battery_asset.parameters.initial_energy_mwh
        for period in axes(battery_energy_mwh, 2)
            delta_soc_abs[battery_index, period] = abs(battery_energy_mwh[battery_index, period] - previous_energy_mwh)
            previous_energy_mwh = battery_energy_mwh[battery_index, period]
        end
    end

    return delta_soc_abs
end

function period_sum(values::Matrix{Float64}, n_periods::Int)::Vector{Float64}
    if size(values, 1) == 0
        return zeros(n_periods)
    end

    return vec(sum(values; dims = 1))
end

function hydro_volume_matrix(flow_m3s::Matrix{Float64}, duration_hours::Vector{Float64})::Matrix{Float64}
    volumes = zeros(size(flow_m3s))
    for period in eachindex(duration_hours)
        volumes[:, period] .= flow_m3s[:, period] .* duration_hours[period] .* HM3_PER_M3S_HOUR
    end

    return volumes
end

function hydro_generation_flow_breakpoints(hydro::HydroAssetParameters)::Vector{Float64}
    return [point[1] for point in hydro.generation_curve]
end

function hydro_generation_power_breakpoints(hydro::HydroAssetParameters)::Vector{Float64}
    return [point[2] for point in hydro.generation_curve]
end

function hydro_reservoir_storage_breakpoints(hydro::HydroAssetParameters)::Vector{Float64}
    return [point[1] for point in hydro.reservoir_curve]
end

function hydro_reservoir_elevation_breakpoints(hydro::HydroAssetParameters)::Vector{Float64}
    return [point[2] for point in hydro.reservoir_curve]
end

function hydro_turbine_flow_lower_bound(hydro::HydroAssetParameters)::Float64
    if hydro.turbine_flow_min_m3s !== nothing
        return hydro.turbine_flow_min_m3s
    end
    if hydro.generation_mode == "piecewise_linear"
        return first(hydro.generation_curve)[1]
    end
    return 0.0
end

function hydro_turbine_flow_upper_bound(hydro::HydroAssetParameters)::Float64
    if hydro.turbine_flow_max_m3s !== nothing
        return hydro.turbine_flow_max_m3s
    end
    return last(hydro.generation_curve)[1]
end

function hydro_power_upper_bound(hydro::HydroAssetParameters)::Float64
    if hydro.power_max_mw !== nothing
        return hydro.power_max_mw
    end
    if hydro.generation_mode == "piecewise_linear"
        return maximum(hydro_generation_power_breakpoints(hydro))
    end
    return hydro.power_per_flow_mw_per_m3s * hydro_turbine_flow_upper_bound(hydro)
end

function reservoir_elevation_masl(hydro::HydroAssetParameters, storage_hm3::Float64)::Float64
    curve = hydro.reservoir_curve
    if storage_hm3 <= first(curve)[1]
        return first(curve)[2]
    elseif storage_hm3 >= last(curve)[1]
        return last(curve)[2]
    end

    for index in 2:length(curve)
        previous_storage, previous_elevation = curve[index - 1]
        next_storage, next_elevation = curve[index]
        if storage_hm3 <= next_storage
            fraction = (storage_hm3 - previous_storage) / (next_storage - previous_storage)
            return previous_elevation + fraction * (next_elevation - previous_elevation)
        end
    end

    return last(curve)[2]
end

function uses_separate_price_case(data::SystemOptimizationData)::Bool
    return any(data.uses_separate_prices)
end

function system_price_mode(data::SystemOptimizationData)::String
    return uses_separate_price_case(data) ? "separate_import_export" : "legacy_single_price"
end

function legacy_price_vector(data::SystemOptimizationData)::Vector{Float64}
    return [price === nothing ? NaN : price for price in data.price_usd_per_mwh]
end

function system_dispatch_dataframe(data::SystemOptimizationData, result::SystemDispatchResult)::DataFrame
    n_periods = length(data.timestamp)
    grid_import = period_sum(result.p_grid_import_mw, n_periods)
    grid_export = period_sum(result.p_grid_export_mw, n_periods)
    renewable_used = period_sum(result.p_renewable_used_mw, n_periods)
    renewable_curtailed = period_sum(result.p_renewable_curtailed_mw, n_periods)
    load_demand = period_sum(data.load_demand_mw, n_periods)
    battery_charge = period_sum(result.p_battery_charge_mw, n_periods)
    battery_discharge = period_sum(result.p_battery_discharge_mw, n_periods)
    battery_energy = period_sum(result.battery_energy_mwh, n_periods)
    battery_delta_soc_abs = period_sum(result.battery_delta_soc_abs_mwh, n_periods)
    battery_degradation_cost = period_sum(result.battery_degradation_cost_usd, n_periods)
    curtailment_penalty = period_sum(result.curtailment_penalty_usd, n_periods)
    hydro_spill_penalty = period_sum(result.hydro_spill_penalty_usd, n_periods)
    hydro_terminal_value = zeros(n_periods)
    if n_periods > 0
        hydro_terminal_value[end] = sum(result.hydro_terminal_water_value_usd)
    end
    period_profit =
        result.market_value_usd .- battery_degradation_cost .- curtailment_penalty .- hydro_spill_penalty .+ hydro_terminal_value
    frame = DataFrame(
        timestamp = string.(data.timestamp),
        duration_hours = data.duration_hours,
    )

    if uses_separate_price_case(data)
        frame.import_price_usd_per_mwh = data.import_price_usd_per_mwh
        frame.export_price_usd_per_mwh = data.export_price_usd_per_mwh
    else
        frame.price_usd_per_mwh = legacy_price_vector(data)
    end

    frame.grid_import_mw = grid_import
    frame.grid_export_mw = grid_export
    frame.net_grid_export_mw = grid_export .- grid_import
    frame.renewable_used_mw = renewable_used
    frame.renewable_curtailed_mw = renewable_curtailed
    frame.load_demand_mw = load_demand
    if !isempty(data.hydros)
        frame.total_hydro_power_mw = period_sum(result.hydro_power_mw, n_periods)
        frame.total_hydro_inflow_m3s = period_sum(data.hydro_inflow_m3s, n_periods)
        frame.total_hydro_turbine_flow_m3s = period_sum(result.hydro_turbine_flow_m3s, n_periods)
        frame.total_hydro_spill_flow_m3s = period_sum(result.hydro_spill_flow_m3s, n_periods)
        frame.total_hydro_storage_hm3 = period_sum(result.hydro_storage_hm3, n_periods)
        frame.total_hydro_spill_penalty_usd = hydro_spill_penalty
        frame.total_hydro_terminal_water_value_usd = hydro_terminal_value
    end
    frame.battery_charge_mw = battery_charge
    frame.battery_discharge_mw = battery_discharge
    frame.battery_net_discharge_mw = battery_discharge .- battery_charge
    frame.battery_energy_mwh = battery_energy
    frame.battery_delta_soc_abs_mwh = battery_delta_soc_abs

    if uses_separate_price_case(data)
        frame.import_cost_usd = result.import_cost_usd
        frame.export_revenue_usd = result.export_revenue_usd
        frame.net_market_value_usd = result.market_value_usd
    end

    frame.market_value_usd = result.market_value_usd
    frame.battery_degradation_cost_usd = battery_degradation_cost
    frame.curtailment_penalty_usd = curtailment_penalty
    frame.period_profit_usd = period_profit

    return frame
end

function system_asset_dispatch_dataframe(data::SystemOptimizationData, result::SystemDispatchResult)::DataFrame
    timestamp = String[]
    duration_hours = Float64[]
    price_usd_per_mwh = Vector{Union{Float64,Missing}}()
    import_price_usd_per_mwh = Float64[]
    export_price_usd_per_mwh = Float64[]
    asset_id = String[]
    asset_type = String[]
    grid_import_mw = Float64[]
    grid_export_mw = Float64[]
    renewable_used_mw = Float64[]
    renewable_curtailed_mw = Float64[]
    load_demand_mw = Float64[]
    battery_charge_mw = Float64[]
    battery_discharge_mw = Float64[]
    battery_energy_mwh = Float64[]
    battery_delta_soc_abs_mwh = Float64[]

    for period in eachindex(data.timestamp)
        for (grid_index, grid) in enumerate(data.grids)
            push_system_asset_row!(
                timestamp,
                duration_hours,
                price_usd_per_mwh,
                import_price_usd_per_mwh,
                export_price_usd_per_mwh,
                asset_id,
                asset_type,
                grid_import_mw,
                grid_export_mw,
                renewable_used_mw,
                renewable_curtailed_mw,
                load_demand_mw,
                battery_charge_mw,
                battery_discharge_mw,
                battery_energy_mwh,
                battery_delta_soc_abs_mwh,
                data,
                period,
                grid.id,
                "grid",
                result.p_grid_import_mw[grid_index, period],
                result.p_grid_export_mw[grid_index, period],
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
            )
        end

        for (renewable_index, renewable) in enumerate(data.renewables)
            push_system_asset_row!(
                timestamp,
                duration_hours,
                price_usd_per_mwh,
                import_price_usd_per_mwh,
                export_price_usd_per_mwh,
                asset_id,
                asset_type,
                grid_import_mw,
                grid_export_mw,
                renewable_used_mw,
                renewable_curtailed_mw,
                load_demand_mw,
                battery_charge_mw,
                battery_discharge_mw,
                battery_energy_mwh,
                battery_delta_soc_abs_mwh,
                data,
                period,
                renewable.id,
                "renewable",
                0.0,
                0.0,
                result.p_renewable_used_mw[renewable_index, period],
                result.p_renewable_curtailed_mw[renewable_index, period],
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
            )
        end

        for (load_index, load) in enumerate(data.loads)
            push_system_asset_row!(
                timestamp,
                duration_hours,
                price_usd_per_mwh,
                import_price_usd_per_mwh,
                export_price_usd_per_mwh,
                asset_id,
                asset_type,
                grid_import_mw,
                grid_export_mw,
                renewable_used_mw,
                renewable_curtailed_mw,
                load_demand_mw,
                battery_charge_mw,
                battery_discharge_mw,
                battery_energy_mwh,
                battery_delta_soc_abs_mwh,
                data,
                period,
                load.id,
                "load",
                0.0,
                0.0,
                0.0,
                0.0,
                data.load_demand_mw[load_index, period],
                0.0,
                0.0,
                0.0,
                0.0,
            )
        end

        for (battery_index, battery) in enumerate(data.batteries)
            push_system_asset_row!(
                timestamp,
                duration_hours,
                price_usd_per_mwh,
                import_price_usd_per_mwh,
                export_price_usd_per_mwh,
                asset_id,
                asset_type,
                grid_import_mw,
                grid_export_mw,
                renewable_used_mw,
                renewable_curtailed_mw,
                load_demand_mw,
                battery_charge_mw,
                battery_discharge_mw,
                battery_energy_mwh,
                battery_delta_soc_abs_mwh,
                data,
                period,
                battery.id,
                "battery",
                0.0,
                0.0,
                0.0,
                0.0,
                0.0,
                result.p_battery_charge_mw[battery_index, period],
                result.p_battery_discharge_mw[battery_index, period],
                result.battery_energy_mwh[battery_index, period],
                result.battery_delta_soc_abs_mwh[battery_index, period],
            )
        end
    end

    frame = DataFrame(
        timestamp = timestamp,
        duration_hours = duration_hours,
    )

    if uses_separate_price_case(data)
        frame.import_price_usd_per_mwh = import_price_usd_per_mwh
        frame.export_price_usd_per_mwh = export_price_usd_per_mwh
    else
        frame.price_usd_per_mwh = price_usd_per_mwh
    end

    frame.asset_id = asset_id
    frame.asset_type = asset_type
    frame.grid_import_mw = grid_import_mw
    frame.grid_export_mw = grid_export_mw
    frame.renewable_used_mw = renewable_used_mw
    frame.renewable_curtailed_mw = renewable_curtailed_mw
    frame.load_demand_mw = load_demand_mw
    frame.battery_charge_mw = battery_charge_mw
    frame.battery_discharge_mw = battery_discharge_mw
    frame.battery_energy_mwh = battery_energy_mwh
    frame.battery_delta_soc_abs_mwh = battery_delta_soc_abs_mwh

    if !isempty(data.hydros)
        frame.hydro_power_mw = zeros(nrow(frame))
        frame.hydro_inflow_m3s = zeros(nrow(frame))
        frame.hydro_turbine_flow_m3s = zeros(nrow(frame))
        frame.hydro_spill_flow_m3s = zeros(nrow(frame))
        frame.hydro_inflow_volume_hm3 = zeros(nrow(frame))
        frame.hydro_turbine_volume_hm3 = zeros(nrow(frame))
        frame.hydro_spill_volume_hm3 = zeros(nrow(frame))
        frame.hydro_storage_hm3 = zeros(nrow(frame))
        frame.hydro_reservoir_elevation_masl = zeros(nrow(frame))
        frame.hydro_spill_penalty_usd = zeros(nrow(frame))
        frame.hydro_terminal_water_value_usd = zeros(nrow(frame))

        hydro_timestamp = String[]
        hydro_duration_hours = Float64[]
        hydro_price_usd_per_mwh = Vector{Union{Float64,Missing}}()
        hydro_import_price_usd_per_mwh = Float64[]
        hydro_export_price_usd_per_mwh = Float64[]
        hydro_asset_id = String[]
        hydro_asset_type = String[]
        hydro_grid_import_mw = Float64[]
        hydro_grid_export_mw = Float64[]
        hydro_renewable_used_mw = Float64[]
        hydro_renewable_curtailed_mw = Float64[]
        hydro_load_demand_mw = Float64[]
        hydro_battery_charge_mw = Float64[]
        hydro_battery_discharge_mw = Float64[]
        hydro_battery_energy_mwh = Float64[]
        hydro_battery_delta_soc_abs_mwh = Float64[]
        hydro_power_mw = Float64[]
        hydro_inflow_m3s = Float64[]
        hydro_turbine_flow_m3s = Float64[]
        hydro_spill_flow_m3s = Float64[]
        hydro_inflow_volume_hm3 = Float64[]
        hydro_turbine_volume_hm3 = Float64[]
        hydro_spill_volume_hm3 = Float64[]
        hydro_storage_hm3 = Float64[]
        hydro_reservoir_elevation_masl = Float64[]
        hydro_spill_penalty_usd = Float64[]
        hydro_terminal_water_value_usd = Float64[]

        for period in eachindex(data.timestamp)
            for (hydro_index, hydro) in enumerate(data.hydros)
                push!(hydro_timestamp, string(data.timestamp[period]))
                push!(hydro_duration_hours, data.duration_hours[period])
                legacy_price = data.price_usd_per_mwh[period]
                push!(hydro_price_usd_per_mwh, legacy_price === nothing ? missing : legacy_price)
                push!(hydro_import_price_usd_per_mwh, data.import_price_usd_per_mwh[period])
                push!(hydro_export_price_usd_per_mwh, data.export_price_usd_per_mwh[period])
                push!(hydro_asset_id, hydro.id)
                push!(hydro_asset_type, "hydro")
                push!(hydro_grid_import_mw, 0.0)
                push!(hydro_grid_export_mw, 0.0)
                push!(hydro_renewable_used_mw, 0.0)
                push!(hydro_renewable_curtailed_mw, 0.0)
                push!(hydro_load_demand_mw, 0.0)
                push!(hydro_battery_charge_mw, 0.0)
                push!(hydro_battery_discharge_mw, 0.0)
                push!(hydro_battery_energy_mwh, 0.0)
                push!(hydro_battery_delta_soc_abs_mwh, 0.0)
                push!(hydro_power_mw, result.hydro_power_mw[hydro_index, period])
                push!(hydro_inflow_m3s, data.hydro_inflow_m3s[hydro_index, period])
                push!(hydro_turbine_flow_m3s, result.hydro_turbine_flow_m3s[hydro_index, period])
                push!(hydro_spill_flow_m3s, result.hydro_spill_flow_m3s[hydro_index, period])
                push!(hydro_inflow_volume_hm3, result.hydro_inflow_volume_hm3[hydro_index, period])
                push!(hydro_turbine_volume_hm3, result.hydro_turbine_volume_hm3[hydro_index, period])
                push!(hydro_spill_volume_hm3, result.hydro_spill_volume_hm3[hydro_index, period])
                push!(hydro_storage_hm3, result.hydro_storage_hm3[hydro_index, period])
                push!(hydro_reservoir_elevation_masl, result.hydro_reservoir_elevation_masl[hydro_index, period])
                push!(hydro_spill_penalty_usd, result.hydro_spill_penalty_usd[hydro_index, period])
                terminal_value = period == length(data.timestamp) ? result.hydro_terminal_water_value_usd[hydro_index] : 0.0
                push!(hydro_terminal_water_value_usd, terminal_value)
            end
        end

        hydro_frame = DataFrame(
            timestamp = hydro_timestamp,
            duration_hours = hydro_duration_hours,
        )
        if uses_separate_price_case(data)
            hydro_frame.import_price_usd_per_mwh = hydro_import_price_usd_per_mwh
            hydro_frame.export_price_usd_per_mwh = hydro_export_price_usd_per_mwh
        else
            hydro_frame.price_usd_per_mwh = hydro_price_usd_per_mwh
        end
        hydro_frame.asset_id = hydro_asset_id
        hydro_frame.asset_type = hydro_asset_type
        hydro_frame.grid_import_mw = hydro_grid_import_mw
        hydro_frame.grid_export_mw = hydro_grid_export_mw
        hydro_frame.renewable_used_mw = hydro_renewable_used_mw
        hydro_frame.renewable_curtailed_mw = hydro_renewable_curtailed_mw
        hydro_frame.load_demand_mw = hydro_load_demand_mw
        hydro_frame.battery_charge_mw = hydro_battery_charge_mw
        hydro_frame.battery_discharge_mw = hydro_battery_discharge_mw
        hydro_frame.battery_energy_mwh = hydro_battery_energy_mwh
        hydro_frame.battery_delta_soc_abs_mwh = hydro_battery_delta_soc_abs_mwh
        hydro_frame.hydro_power_mw = hydro_power_mw
        hydro_frame.hydro_inflow_m3s = hydro_inflow_m3s
        hydro_frame.hydro_turbine_flow_m3s = hydro_turbine_flow_m3s
        hydro_frame.hydro_spill_flow_m3s = hydro_spill_flow_m3s
        hydro_frame.hydro_inflow_volume_hm3 = hydro_inflow_volume_hm3
        hydro_frame.hydro_turbine_volume_hm3 = hydro_turbine_volume_hm3
        hydro_frame.hydro_spill_volume_hm3 = hydro_spill_volume_hm3
        hydro_frame.hydro_storage_hm3 = hydro_storage_hm3
        hydro_frame.hydro_reservoir_elevation_masl = hydro_reservoir_elevation_masl
        hydro_frame.hydro_spill_penalty_usd = hydro_spill_penalty_usd
        hydro_frame.hydro_terminal_water_value_usd = hydro_terminal_water_value_usd
        append!(frame, hydro_frame)
    end

    return frame
end

function push_system_asset_row!(
    timestamp,
    duration_hours,
    price_usd_per_mwh,
    import_price_usd_per_mwh,
    export_price_usd_per_mwh,
    asset_id,
    asset_type,
    grid_import_mw,
    grid_export_mw,
    renewable_used_mw,
    renewable_curtailed_mw,
    load_demand_mw,
    battery_charge_mw,
    battery_discharge_mw,
    battery_energy_mwh,
    battery_delta_soc_abs_mwh,
    data::SystemOptimizationData,
    period::Int,
    current_asset_id::String,
    current_asset_type::String,
    current_grid_import_mw::Float64,
    current_grid_export_mw::Float64,
    current_renewable_used_mw::Float64,
    current_renewable_curtailed_mw::Float64,
    current_load_demand_mw::Float64,
    current_battery_charge_mw::Float64,
    current_battery_discharge_mw::Float64,
    current_battery_energy_mwh::Float64,
    current_battery_delta_soc_abs_mwh::Float64,
)
    push!(timestamp, string(data.timestamp[period]))
    push!(duration_hours, data.duration_hours[period])
    legacy_price = data.price_usd_per_mwh[period]
    push!(price_usd_per_mwh, legacy_price === nothing ? missing : legacy_price)
    push!(import_price_usd_per_mwh, data.import_price_usd_per_mwh[period])
    push!(export_price_usd_per_mwh, data.export_price_usd_per_mwh[period])
    push!(asset_id, current_asset_id)
    push!(asset_type, current_asset_type)
    push!(grid_import_mw, current_grid_import_mw)
    push!(grid_export_mw, current_grid_export_mw)
    push!(renewable_used_mw, current_renewable_used_mw)
    push!(renewable_curtailed_mw, current_renewable_curtailed_mw)
    push!(load_demand_mw, current_load_demand_mw)
    push!(battery_charge_mw, current_battery_charge_mw)
    push!(battery_discharge_mw, current_battery_discharge_mw)
    push!(battery_energy_mwh, current_battery_energy_mwh)
    push!(battery_delta_soc_abs_mwh, current_battery_delta_soc_abs_mwh)
end

function system_summary_dict(
    data::SystemOptimizationData,
    result::SystemDispatchResult,
    run_timestamp::String,
    source_identifiers,
)::Dict{String,Any}
    summary = Dict{String,Any}(
        "case_name" => data.case_name,
        "run_timestamp" => run_timestamp,
        "solver_name" => result.solver_name,
        "solver_status" => result.solver_status,
        "termination_status" => result.termination_status,
        "primal_status" => result.primal_status,
        "objective_value_usd" => result.objective_value_usd,
        "price_mode" => system_price_mode(data),
        "source_identifiers" => Dict{String,Any}(string(key) => value for (key, value) in pairs(source_identifiers)),
        "model_version" => package_version_string(),
    )

    if data.graph.component_rules !== nothing
        summary["component_rule_adapter"] = data.graph.component_rules["adapter"]
        summary["component_rule_contract"] = data.graph.component_rules["version"]
    end
    if !isempty(data.hydros)
        hydro_kpis_by_asset = Dict{String,Any}()
        for (hydro_index, hydro) in enumerate(data.hydros)
            hydro_kpis_by_asset[hydro.id] = Dict{String,Any}(
                "total_hydro_generation_mwh" => sum(
                    result.hydro_power_mw[hydro_index, period] * data.duration_hours[period]
                    for period in eachindex(data.duration_hours)
                ),
                "total_turbine_volume_hm3" => sum(result.hydro_turbine_volume_hm3[hydro_index, :]),
                "total_spill_volume_hm3" => sum(result.hydro_spill_volume_hm3[hydro_index, :]),
                "initial_storage_hm3" => hydro.initial_storage_hm3,
                "final_storage_hm3" => result.hydro_storage_hm3[hydro_index, end],
                "initial_reservoir_elevation_masl" => reservoir_elevation_masl(hydro, hydro.initial_storage_hm3),
                "final_reservoir_elevation_masl" => result.hydro_reservoir_elevation_masl[hydro_index, end],
                "total_spill_penalty_usd" => sum(result.hydro_spill_penalty_usd[hydro_index, :]),
                "terminal_water_value_usd" => result.hydro_terminal_water_value_usd[hydro_index],
            )
        end
        summary["hydro_kpis_by_asset"] = hydro_kpis_by_asset
        summary["hydro_totals"] = Dict{String,Any}(
            "total_hydro_generation_mwh" => sum(
                result.hydro_power_mw[hydro, period] * data.duration_hours[period]
                for hydro in axes(result.hydro_power_mw, 1), period in eachindex(data.duration_hours)
            ),
            "total_turbine_volume_hm3" => sum(result.hydro_turbine_volume_hm3),
            "total_spill_volume_hm3" => sum(result.hydro_spill_volume_hm3),
            "total_spill_penalty_usd" => sum(result.hydro_spill_penalty_usd),
            "terminal_water_value_usd" => sum(result.hydro_terminal_water_value_usd),
        )
    end

    return summary
end

function system_model_metadata_dict(data::SystemOptimizationData)::Dict{String,Any}
    metadata = Dict{String,Any}(
        "model_name" => "one_bus_hybrid_system_dispatch",
        "schema_version" => data.schema_version,
        "bus_id" => data.bus_id,
        "price_mode" => system_price_mode(data),
        "number_of_periods" => length(data.timestamp),
        "asset_ids" => Dict{String,Any}(
            "batteries" => [battery.id for battery in data.batteries],
            "renewables" => [renewable.id for renewable in data.renewables],
            "grids" => [grid.id for grid in data.grids],
            "loads" => [load.id for load in data.loads],
            "hydros" => [hydro.id for hydro in data.hydros],
        ),
        "active_constraint_flags" => Dict{String,Any}(
            "one_bus_balance" => true,
            "renewable_availability_balance" => true,
            "battery_energy_balance" => true,
            "battery_terminal_condition" => any(
                battery.constraints.terminal_condition != "none" for battery in data.batteries
            ),
            "battery_degradation_linear_delta_soc" => any(
                battery.constraints.degradation_linear_delta_soc for battery in data.batteries
            ),
            "hydro_storage_balance" => !isempty(data.hydros),
            "hydro_linear_generation" => any(hydro.generation_mode == "linear" for hydro in data.hydros),
            "hydro_piecewise_generation" => any(
                hydro.generation_mode == "piecewise_linear" for hydro in data.hydros
            ),
            "hydro_reservoir_elevation_curve" => !isempty(data.hydros),
            "hydro_power_max" => any(hydro.power_max_mw !== nothing for hydro in data.hydros),
            "hydro_minimum_release" => any(hydro.minimum_release_m3s > 0 for hydro in data.hydros),
            "hydro_terminal_condition" => any(hydro.terminal_condition != "none" for hydro in data.hydros),
        ),
        "unit_conventions" => Dict{String,Any}(
            "power" => "MW",
            "energy" => "MWh",
            "price" => "USD/MWh",
            "duration" => "hours",
            "revenue_and_cost" => "USD",
            "reservoir_storage" => "hm3",
            "hydro_flow" => "m3/s",
            "reservoir_elevation" => "masl",
            "water_value" => "USD/hm3",
        ),
    )
    if !isempty(data.hydros)
        metadata["hydro_generation_modes"] = Dict{String,Any}(
            hydro.id => hydro.generation_mode for hydro in data.hydros
        )
        metadata["hydro_unit_conventions"] = Dict{String,Any}(
            "storage" => "hm3",
            "flow" => "m3/s",
            "elevation" => "masl",
            "terminal_water_value" => "USD/hm3",
            "spill_penalty" => "USD/hm3",
        )
        metadata["piecewise_linear_library"] = "PiecewiseLinearOpt"
    end

    return metadata
end

function system_case_dict(system_case::SystemGraphData)::Dict{String,Any}
    document = Dict{String,Any}(
        "schema_version" => system_case.schema_version,
        "case_name" => system_case.case_name,
        "nodes" => [
            merge(Dict{String,Any}("id" => node.id, "type" => node.type), node.attributes)
            for node in system_case.nodes
        ],
        "edges" => [
            Dict{String,Any}("from" => edge.from, "to" => edge.to)
            for edge in system_case.edges
        ],
        "time_series" => [system_period_dict(period) for period in system_case.time_series],
        "constraints" => system_case.constraints,
        "solver" => Dict{String,Any}(
            "name" => system_case.solver.name,
            "options" => Dict{String,Any}(string(key) => value for (key, value) in pairs(system_case.solver.options)),
        ),
    )
    if system_case.component_rules !== nothing
        document["component_rules"] = deepcopy(system_case.component_rules)
    end
    return document
end

function system_period_dict(period::SystemPeriodData)::Dict{String,Any}
    period_dict = Dict{String,Any}(
        "timestamp" => string(period.timestamp),
        "duration_hours" => period.duration_hours,
        "renewable_available_power_mw" => period.renewable_available_power_mw,
        "load_demand_mw" => period.load_demand_mw,
    )
    if !isempty(period.hydro_inflow_m3s)
        period_dict["hydro_inflow_m3s"] = period.hydro_inflow_m3s
    end

    if period.uses_separate_prices
        period_dict["import_price_usd_per_mwh"] = period.import_price_usd_per_mwh
        period_dict["export_price_usd_per_mwh"] = period.export_price_usd_per_mwh
        if period.price_usd_per_mwh !== nothing
            period_dict["price_usd_per_mwh"] = period.price_usd_per_mwh
        end
    else
        period_dict["price_usd_per_mwh"] = period.price_usd_per_mwh
    end

    return period_dict
end

function system_case_source_identifiers(path::AbstractString)::Dict{String,Any}
    return Dict{String,Any}(
        "system_case" => abspath(path),
    )
end

function required_vector(config, key::AbstractString)
    value = required_value(config, key)
    if !(value isa AbstractVector)
        throw(ArgumentError("$key must be an array; got $(repr(value))"))
    end

    return value
end

function required_dict(config, key::AbstractString)::Dict{String,Any}
    value = required_value(config, key)
    try
        return to_string_key_dict(value)
    catch
        throw(ArgumentError("$key must be an object; got $(repr(value))"))
    end
end

function optional_dict(config, key::AbstractString)::Dict{String,Any}
    if !haskey(config, key) || config[key] === nothing
        return Dict{String,Any}()
    end

    return to_string_key_dict(config[key])
end

function optional_bool(config, key::AbstractString, default::Bool)::Bool
    if !haskey(config, key) || config[key] === nothing
        return default
    end

    value = config[key]
    if !(value isa Bool)
        throw(ArgumentError("$key must be boolean; got $(repr(value))"))
    end

    return value
end

function optional_string(config, key::AbstractString, default::String)::String
    if !haskey(config, key) || config[key] === nothing
        return default
    end

    return parse_required_string(config[key], key)
end

function to_string_key_dict(value)::Dict{String,Any}
    if value isa Dict
        return Dict{String,Any}(string(key) => item for (key, item) in pairs(value))
    end

    return Dict{String,Any}(string(key) => item for (key, item) in pairs(value))
end

function plain_error_message(error)::String
    return error isa ArgumentError ? error.msg : sprint(showerror, error)
end
