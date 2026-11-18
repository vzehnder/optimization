using Dates
using JSON3
using EnergyDispatch
using HiGHS

function usage()
    return "Usage: julia --project=. scripts/run_system_case.jl SYSTEM_CASE_PATH --output-root OUTPUT_ROOT [--run-timestamp ISO_DATETIME]"
end

function required_option_value(args::Vector{String}, index::Int, option::String)::String
    if index >= length(args)
        throw(ArgumentError("$option requires a value. $(usage())"))
    end

    return args[index + 1]
end

function parse_cli_args(args::Vector{String})
    system_case_path = nothing
    output_root = "outputs"
    run_timestamp = nothing

    index = 1
    while index <= length(args)
        arg = args[index]
        if arg == "--output-root"
            output_root = required_option_value(args, index, arg)
            index += 2
        elseif startswith(arg, "--output-root=")
            output_root = split(arg, "="; limit = 2)[2]
            index += 1
        elseif arg == "--run-timestamp"
            run_timestamp = DateTime(required_option_value(args, index, arg))
            index += 2
        elseif startswith(arg, "--run-timestamp=")
            run_timestamp = DateTime(split(arg, "="; limit = 2)[2])
            index += 1
        elseif startswith(arg, "--")
            throw(ArgumentError("unsupported option $arg. $(usage())"))
        elseif system_case_path === nothing
            system_case_path = arg
            index += 1
        else
            throw(ArgumentError("unexpected positional argument $arg. $(usage())"))
        end
    end

    if system_case_path === nothing
        throw(ArgumentError("SYSTEM_CASE_PATH is required. $(usage())"))
    end

    return system_case_path, output_root, run_timestamp
end

function system_cli_success_payload(run_output::EnergyDispatch.SystemRunOutput)
    return Dict{String,Any}(
        "case_name" => run_output.case_name,
        "run_timestamp" => run_output.run_timestamp,
        "output_dir" => run_output.output_dir,
        "summary_path" => run_output.summary_path,
        "termination_status" => run_output.result.termination_status,
        "primal_status" => run_output.result.primal_status,
    )
end

function main(args::Vector{String})::Int
    try
        system_case_path, output_root, run_timestamp = parse_cli_args(args)
        versions = Dict(
            "julia" => string(VERSION),
            "engine" => string(pkgversion(EnergyDispatch)),
            "highs_package" => string(pkgversion(HiGHS)),
            "highs" => join((HiGHS.Highs_versionMajor(), HiGHS.Highs_versionMinor(), HiGHS.Highs_versionPatch()), "."),
        )
        expected = get(ENV, "BESS_EXPECTED_RUNTIME", "")
        if !isempty(expected) && JSON3.read(expected, Dict{String,String}) != versions
            JSON3.write(stderr, Dict("status" => "error", "code" => "INCOMPATIBLE_RUNTIME",
                "message" => "Las versiones cargadas de Julia, EnergyDispatch o HiGHS no coinciden con el entorno histórico.",
                "runtime_versions" => versions))
            return 1
        end
        run_output = EnergyDispatch.run_system_case(
            system_case_path;
            output_root = output_root,
            run_timestamp = run_timestamp,
            progress_path = get(ENV, "BESS_RUN_PROGRESS_PATH", nothing),
            solver_log_path = get(ENV, "BESS_SOLVER_LOG_PATH", nothing),
        )

        payload = system_cli_success_payload(run_output)
        payload["runtime_versions"] = versions
        JSON3.write(stdout, payload)
        println()
        return 0
    catch error
        payload = Dict{String,Any}(
            "status" => "error",
            "code" => "SOLVE_ERROR",
            "message" => sprint(showerror, error),
        )
        if error isa EnergyDispatch.NoPrimalSolution
            payload["termination_status"] = error.termination_status
            payload["primal_status"] = error.primal_status
            payload["code"] = error.termination_status == "INFEASIBLE" ? "SOLVER_INFEASIBLE" :
                error.termination_status == "TIME_LIMIT" ? "SOLVER_TIME_LIMIT" :
                error.termination_status == "INTERRUPTED" ? "SOLVER_INTERRUPTED" : "SOLVER_NO_PRIMAL"
        end
        JSON3.write(stderr, payload)
        println(stderr)
        return 1
    end
end

exit(main(ARGS))
